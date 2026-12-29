import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { NotFoundError, UnauthorizedError, UnprocessableError } from '../../core/errors';
import { logger } from '../../core/logger';
import { prisma } from '../../core/prisma';
import { withTransaction } from '../../core/tx';
import type { Actor, Tx } from '../../core/types';
import { MediaKind, Role } from '../../generated/prisma/client';
import { enqueue } from '../../jobs/queue';
import { imageOrder, imageSelect, toImageDto, withAvatar } from '../../media/dto';
import { type ImagePreset, processImage } from '../../media/images';
import { mediaStorage } from '../../media/storage';
import type { UploadedFile } from '../../media/upload';
import { toPublicUser } from '../users/users.dto';

export const MAX_SERVICE_IMAGES = 8;

export const ReorderImagesBody = z.object({
    imageIds: z
        .array(z.uuid())
        .min(1)
        .max(MAX_SERVICE_IMAGES)
        .meta({ description: "All of the service's image ids in the new order; the first is the cover" }),
});

const tooManyImages = () =>
    new UnprocessableError(`A service can have at most ${MAX_SERVICE_IMAGES} images`, 'TOO_MANY_IMAGES', {
        max: MAX_SERVICE_IMAGES,
    });

interface StoredImage {
    id: string;
    key: string;
    thumbKey: string;
    width: number;
    height: number;
    bytes: number;
}

/** Validates and renders the upload, then writes both variants to the media storage. */
async function storeImage(file: UploadedFile, preset: ImagePreset, prefix: string): Promise<StoredImage> {
    const { full, thumb } = await processImage(file.buffer, preset);
    const id = randomUUID();
    const stored = {
        id,
        key: `${prefix}/${id}.webp`,
        thumbKey: `${prefix}/${id}-thumb.webp`,
        width: full.width,
        height: full.height,
        bytes: full.buffer.length,
    };
    const storage = await mediaStorage();
    const writes = await Promise.allSettled([
        storage.put(stored.key, full.buffer, 'image/webp'),
        storage.put(stored.thumbKey, thumb.buffer, 'image/webp'),
    ]);
    const failed = writes.find((w): w is PromiseRejectedResult => w.status === 'rejected');
    if (failed) {
        // one variant may have been written: remove both before reporting the failure
        await storage
            .delete([stored.key, stored.thumbKey])
            .catch((err: unknown) => logger.warn({ err, key: stored.key }, 'could not remove a partial upload'));
        throw failed.reason;
    }
    return stored;
}

/**
 * The files are written before the database row (so a row never points at a missing file). If the
 * database part fails, the files just written are removed again; the database error is reported.
 */
async function commitOrDiscard<T>(stored: StoredImage, write: () => Promise<T>): Promise<T> {
    try {
        return await write();
    } catch (e) {
        const keys = [stored.key, stored.thumbKey];
        await (
            await mediaStorage()
        )
            .delete(keys)
            .catch((err: unknown) => logger.warn({ err, keys }, 'could not remove the files of a failed upload'));
        throw e;
    }
}

/**
 * Deletes media rows and enqueues the deletion of their files, in the caller's transaction: the
 * files go only if the rows are really gone (transactional outbox), and a failed delete is retried.
 */
export async function removeMedia(tx: Tx, ids: string[]) {
    if (!ids.length) return;
    const rows = await tx.media.findMany({ where: { id: { in: ids } }, select: { key: true, thumbKey: true } });
    if (!rows.length) return;
    await tx.media.deleteMany({ where: { id: { in: ids } } });
    await enqueue(tx, 'media.delete', { keys: rows.flatMap((r) => [r.key, r.thumbKey]) });
}

// ---- avatars --------------------------------------------------------------------------------------

/**
 * Locks the user row (the same lock account deletion takes first), so an upload still in flight
 * when the account is deleted cannot attach a new picture to it afterwards.
 */
async function lockUserAvatar(tx: Tx, userId: string) {
    const [row] = await tx.$queryRaw<{ avatarId: string | null; isActive: boolean }[]>`
        SELECT "avatarId", "isActive" FROM "User" WHERE id = ${userId} FOR UPDATE`;
    if (!row) throw new NotFoundError('User');
    if (!row.isActive) throw new UnauthorizedError('Account disabled', 'ACCOUNT_DISABLED');
    return row.avatarId;
}

/** Sets or replaces the caller's profile picture; the previous one is deleted. */
export async function setAvatar(userId: string, file: UploadedFile) {
    const stored = await storeImage(file, 'avatar', `avatars/${userId}`);
    return commitOrDiscard(stored, () =>
        withTransaction(async (tx) => {
            const previous = await lockUserAvatar(tx, userId);
            await tx.media.create({ data: { ...stored, kind: MediaKind.AVATAR, ownerId: userId } });
            const user = await tx.user.update({
                where: { id: userId },
                data: { avatarId: stored.id },
                include: withAvatar,
            });
            if (previous) await removeMedia(tx, [previous]);
            return toPublicUser(user);
        }),
    );
}

export async function removeAvatar(userId: string) {
    await withTransaction(async (tx) => {
        const current = await lockUserAvatar(tx, userId);
        if (!current) return;
        await tx.user.update({ where: { id: userId }, data: { avatarId: null } });
        await removeMedia(tx, [current]);
    });
}

// ---- service images -------------------------------------------------------------------------------

/**
 * Locks the service row (serializes concurrent uploads, deletes and reorders of its images).
 * Someone else's service is reported as not found (no existence leak).
 */
async function lockManagedService(tx: Tx, actor: Actor, serviceId: string) {
    // the provider's account state is read after the lock: a provider deleted meanwhile gets no new photos
    const [row] = await tx.$queryRaw<{ providerId: string; providerActive: boolean }[]>`
        SELECT s."providerId", u."isActive" AS "providerActive"
        FROM "Service" s JOIN "User" u ON u.id = s."providerId"
        WHERE s.id = ${serviceId}
        FOR UPDATE OF s`;
    if (!row || (actor.role !== Role.ADMIN && row.providerId !== actor.id)) throw new NotFoundError('Service');
    if (!row.providerActive) throw new UnprocessableError('The provider account is not active', 'PROVIDER_INACTIVE');
    return row;
}

async function listImages(db: Tx, serviceId: string) {
    const rows = await db.media.findMany({ where: { serviceId }, select: imageSelect, orderBy: imageOrder });
    return rows.map(toImageDto);
}

export async function addServiceImage(actor: Actor, serviceId: string, file: UploadedFile) {
    // cheap checks before the image is processed; repeated under the lock below
    const service = await prisma.service.findFirst({
        where: actor.role === Role.ADMIN ? { id: serviceId } : { id: serviceId, providerId: actor.id },
        select: { _count: { select: { images: true } } },
    });
    if (!service) throw new NotFoundError('Service');
    if (service._count.images >= MAX_SERVICE_IMAGES) throw tooManyImages();

    const stored = await storeImage(file, 'service', `services/${serviceId}`);
    return commitOrDiscard(stored, () =>
        withTransaction(async (tx) => {
            const { providerId } = await lockManagedService(tx, actor, serviceId);
            const existing = await tx.media.aggregate({
                where: { serviceId },
                _count: { _all: true },
                _max: { position: true },
            });
            if (existing._count._all >= MAX_SERVICE_IMAGES) throw tooManyImages();
            const created = await tx.media.create({
                data: {
                    ...stored,
                    kind: MediaKind.SERVICE_IMAGE,
                    ownerId: providerId, // the images belong to the provider, whoever uploaded them
                    serviceId,
                    position: (existing._max.position ?? -1) + 1,
                },
                select: imageSelect,
            });
            return toImageDto(created);
        }),
    );
}

export async function deleteServiceImage(actor: Actor, serviceId: string, imageId: string) {
    await withTransaction(async (tx) => {
        await lockManagedService(tx, actor, serviceId);
        const image = await tx.media.findFirst({ where: { id: imageId, serviceId }, select: { id: true } });
        if (!image) throw new NotFoundError('Image');
        await removeMedia(tx, [image.id]);
    });
}

/** Sets the display order; the list must contain each of the service's images exactly once. */
export async function reorderServiceImages(actor: Actor, serviceId: string, imageIds: string[]) {
    return withTransaction(async (tx) => {
        await lockManagedService(tx, actor, serviceId);
        const current = await tx.media.findMany({ where: { serviceId }, select: { id: true } });
        const known = new Set(current.map((m) => m.id));
        const sameSet =
            imageIds.length === known.size &&
            new Set(imageIds).size === imageIds.length &&
            imageIds.every((id) => known.has(id));
        if (!sameSet) {
            throw new UnprocessableError(
                "imageIds must list each of the service's images exactly once",
                'IMAGE_ORDER_MISMATCH',
                { imageIds: [...known] },
            );
        }
        for (const [position, id] of imageIds.entries()) {
            await tx.media.update({ where: { id }, data: { position } });
        }
        return listImages(tx, serviceId);
    });
}
