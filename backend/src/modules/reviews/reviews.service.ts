import { clock } from '../../core/clock';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../../core/errors';
import { offsetArgs, offsetPage, Page } from '../../core/pagination';
import { prisma } from '../../core/prisma';
import { withTransaction } from '../../core/tx';
import type { Actor, Tx } from '../../core/types';
import { BookingStatus, Prisma, Role } from '../../generated/prisma/client';
import { engagementEmail, engagementNotice } from '../../email/templates';
import { dispatch } from '../notifications/delivery';

const reviewSelect = {
    id: true,
    bookingId: true,
    serviceId: true,
    rating: true,
    comment: true,
    reply: true,
    repliedAt: true,
    createdAt: true,
    updatedAt: true,
    user: { select: { id: true, name: true, nameAr: true } },
} satisfies Prisma.ReviewSelect;

function toDto(r: Prisma.ReviewGetPayload<{ select: typeof reviewSelect }>) {
    const { user, reply, repliedAt, ...rest } = r;
    return {
        ...rest,
        author: user,
        reply: reply !== null && repliedAt ? { text: reply, repliedAt: repliedAt.toISOString() } : null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
    };
}

/**
 * Keeps Service.ratingCount/ratingSum/ratingAvg exact under concurrency: one UPDATE with relative
 * increments (the row lock serializes concurrent writers; the right-hand side sees the current row),
 * never read-modify-write, and never a recount that could miss another transaction's uncommitted review.
 */
export async function adjustRating(tx: Tx, serviceId: string, deltaSum: number, deltaCount: number) {
    await tx.$executeRaw`
        UPDATE "Service"
        SET "ratingSum" = "ratingSum" + ${deltaSum}::int,
            "ratingCount" = "ratingCount" + ${deltaCount}::int,
            "ratingAvg" = CASE
                WHEN "ratingCount" + ${deltaCount}::int > 0
                THEN round(("ratingSum" + ${deltaSum}::int)::numeric / ("ratingCount" + ${deltaCount}::int), 2)
            END
        WHERE id = ${serviceId}`;
}

export async function listReviews(serviceId: string, q: { page: number; limit: number }) {
    if (!(await prisma.service.findUnique({ where: { id: serviceId }, select: { id: true } })))
        throw new NotFoundError('Service');
    // reviews hidden by moderation are out of the list and of the rating
    const where = { serviceId, hiddenAt: null };
    const [items, total, byRating] = await Promise.all([
        prisma.review.findMany({
            where,
            select: reviewSelect,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            ...offsetArgs(q),
        }),
        prisma.review.count({ where }),
        prisma.review.groupBy({ by: ['rating'], where, _count: { _all: true } }),
    ]);
    // how many reviews gave each number of stars (for the summary bars)
    const distribution = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 } as Record<string, number>;
    for (const r of byRating) distribution[String(r.rating)] = r._count._all;
    const page = offsetPage(items.map(toDto), q, total);
    return new Page(page.items, { ...page.meta, distribution });
}

/**
 * The customer of a COMPLETED booking reviews it, once. Visibility follows the booking: anyone
 * who can't see the booking gets 404; its provider or an admin gets 403.
 */
export async function createReview(actor: Actor, bookingId: string, input: { rating: number; comment?: string }) {
    const visible =
        actor.role === Role.ADMIN
            ? { id: bookingId }
            : { id: bookingId, OR: [{ customerId: actor.id }, { providerId: actor.id }] };
    const booking = await prisma.booking.findFirst({
        where: visible,
        select: { id: true, customerId: true, serviceId: true, status: true, reviews: { select: { id: true } } },
    });
    if (!booking) throw new NotFoundError('Booking');
    if (booking.customerId !== actor.id) {
        throw new ForbiddenError('Only the customer of a booking can review it', 'REVIEW_NOT_ALLOWED');
    }
    if (booking.status !== BookingStatus.COMPLETED) {
        throw new UnprocessableError('Only completed bookings can be reviewed', 'BOOKING_NOT_COMPLETED');
    }
    const alreadyReviewed = new ConflictError('You already reviewed this booking', 'ALREADY_REVIEWED');
    if (booking.reviews.length > 0) throw alreadyReviewed;

    try {
        const review = await withTransaction(async (tx) => {
            const created = await tx.review.create({
                data: { ...input, bookingId, userId: actor.id, serviceId: booking.serviceId },
                select: reviewSelect,
            });
            await adjustRating(tx, booking.serviceId, input.rating, 1);
            return created;
        });
        return toDto(review);
    } catch (e) {
        // a concurrent duplicate loses on the unique bookingId
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw alreadyReviewed;
        throw e;
    }
}

/** Locks the review row so a concurrent edit or delete can't make the aggregate drift. */
async function lockOwnedReview(tx: Tx, actor: Actor, id: string, allowAdmin: boolean) {
    const [row] = await tx.$queryRaw<{ userId: string; serviceId: string; rating: number; hiddenAt: Date | null }[]>`
        SELECT "userId", "serviceId", rating, "hiddenAt" FROM "Review" WHERE id = ${id} FOR UPDATE`;
    const mayAct = row && (row.userId === actor.id || (allowAdmin && actor.role === Role.ADMIN));
    if (!row || !mayAct) throw new NotFoundError('Review');
    return row;
}

export async function updateReview(actor: Actor, id: string, input: { rating?: number; comment?: string }) {
    return withTransaction(async (tx) => {
        const old = await lockOwnedReview(tx, actor, id, false);
        const updated = await tx.review.update({ where: { id }, data: input, select: reviewSelect });
        // a hidden review is not in the aggregate
        if (input.rating !== undefined && input.rating !== old.rating && !old.hiddenAt) {
            await adjustRating(tx, old.serviceId, input.rating - old.rating, 0);
        }
        return toDto(updated);
    });
}

export async function deleteReview(actor: Actor, id: string) {
    await withTransaction(async (tx) => {
        const old = await lockOwnedReview(tx, actor, id, true);
        await tx.review.delete({ where: { id } });
        if (!old.hiddenAt) await adjustRating(tx, old.serviceId, -old.rating, -1);
    });
}

// ---- provider replies ---------------------------------------------------------------------------

/** Locks a review and checks that the caller is the provider of the reviewed service. */
async function lockReviewForReply(tx: Tx, actor: Actor, id: string, allowAdmin: boolean) {
    const [row] = await tx.$queryRaw<{ providerId: string; hiddenAt: Date | null; repliedAt: Date | null }[]>`
        SELECT s."providerId", r."hiddenAt", r."repliedAt"
        FROM "Review" r JOIN "Service" s ON s.id = r."serviceId"
        WHERE r.id = ${id} FOR UPDATE OF r`;
    if (!row) throw new NotFoundError('Review');
    if (row.providerId !== actor.id && !(allowAdmin && actor.role === Role.ADMIN)) {
        throw new ForbiddenError('Only the provider of the reviewed service can reply', 'NOT_SERVICE_PROVIDER');
    }
    return row;
}

/**
 * The provider answers a review publicly (one reply, which they can edit). The reviewer is told
 * about the first reply, in the app and by email.
 */
export async function replyToReview(actor: Actor, id: string, text: string) {
    return withTransaction(async (tx) => {
        const row = await lockReviewForReply(tx, actor, id, false);
        if (row.hiddenAt) throw new ConflictError('This review was hidden by moderation', 'REVIEW_HIDDEN');
        const updated = await tx.review.update({
            where: { id },
            data: { reply: text, repliedAt: clock.now() },
            select: {
                ...reviewSelect,
                user: { select: { id: true, name: true, nameAr: true, email: true, locale: true, deletedAt: true } },
                service: {
                    select: {
                        name: true,
                        provider: { select: { name: true, providerProfile: { select: { businessName: true } } } },
                    },
                },
            },
        });
        const author = updated.user;
        if (!row.repliedAt && !author.deletedAt) {
            const ctx = {
                path: `/services/${updated.serviceId}#review-${id}`,
                serviceName: updated.service.name,
                providerName: updated.service.provider.providerProfile?.businessName ?? updated.service.provider.name,
                reply: text,
            };
            await dispatch(tx, [
                {
                    category: 'ACTIVITY',
                    notification: {
                        userId: author.id,
                        type: 'review.replied',
                        ...engagementNotice('review.replied', ctx, author.locale),
                        data: { reviewId: id, serviceId: updated.serviceId },
                        sourceKey: `review-reply:${id}`,
                    },
                    email: engagementEmail('review.replied', author, ctx),
                },
            ]);
        }
        const { service: _s, user, ...rest } = updated;
        return toDto({ ...rest, user: { id: user.id, name: user.name, nameAr: user.nameAr } });
    });
}

/** Removes the reply (its provider, or an admin moderating it). */
export async function deleteReply(actor: Actor, id: string) {
    await withTransaction(async (tx) => {
        await lockReviewForReply(tx, actor, id, true);
        await tx.review.update({ where: { id }, data: { reply: null, repliedAt: null } });
    });
}

// ---- moderation -----------------------------------------------------------------------------------

/**
 * Hides a review (moderation): it leaves the public list and the service rating. Idempotent.
 * Returns the review's author and service for the notice, or null if it was already hidden.
 */
export async function hideReview(tx: Tx, id: string) {
    const [row] = await tx.$queryRaw<{ serviceId: string; rating: number; hiddenAt: Date | null }[]>`
        SELECT "serviceId", rating, "hiddenAt" FROM "Review" WHERE id = ${id} FOR UPDATE`;
    if (!row) throw new NotFoundError('Review');
    if (row.hiddenAt) return null;
    const review = await tx.review.update({
        where: { id },
        data: { hiddenAt: clock.now() },
        select: {
            id: true,
            serviceId: true,
            service: { select: { name: true } },
            user: { select: { id: true, name: true, email: true, locale: true, deletedAt: true } },
        },
    });
    await adjustRating(tx, row.serviceId, -row.rating, -1);
    return review;
}
