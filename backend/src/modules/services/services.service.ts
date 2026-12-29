import { config } from '../../config/env';
import { ConflictError, NotFoundError, UnprocessableError } from '../../core/errors';
import { offsetArgs, offsetPage } from '../../core/pagination';
import { toAmount } from '../../core/money';
import type { ServiceSort } from './services.schemas';
import { assertActiveCategory, toCategoryRef } from '../categories/categories.service';
import { nearbyProviders, type Point } from '../../core/geo';
import { avatarSelect, imageOrder, imageSelect, toAvatarDto, toImageDto } from '../../media/dto';
import { prisma } from '../../core/prisma';
import { serviceIdsMatching } from '../../core/search';
import { placeFilter } from '../providers/provider-profile';
import type { Actor } from '../../core/types';
import { type Prisma, Role } from '../../generated/prisma/client';

const serviceSelect = {
    id: true,
    name: true,
    nameAr: true,
    description: true,
    descriptionAr: true,
    durationMin: true,
    bufferMin: true,
    price: true,
    currency: true,
    autoConfirm: true,
    cancellationCutoffHours: true,
    requiresPrepayment: true,
    isActive: true,
    suspendedAt: true,
    ratingAvg: true,
    ratingCount: true,
    category: { select: { id: true, slug: true, nameEn: true, nameAr: true } },
    createdAt: true,
    // public fields only (F-07)
    provider: {
        select: {
            id: true,
            name: true,
            nameAr: true,
            timezone: true,
            providerProfile: {
                select: { businessName: true, businessNameAr: true, city: true, cityAr: true, area: true, areaAr: true },
            },
            avatar: { select: avatarSelect },
        },
    },
    images: { select: imageSelect, orderBy: imageOrder },
} satisfies Prisma.ServiceSelect;

type ServiceRow = Prisma.ServiceGetPayload<{ select: typeof serviceSelect }>;

export function toServiceDto(s: ServiceRow, distances?: Map<string, number>) {
    const { ratingAvg, ratingCount, category, provider, images, suspendedAt, ...rest } = s;
    const { providerProfile: place, avatar, ...account } = provider;
    const distanceKm = distances?.get(provider.id);
    return {
        ...rest,
        suspended: suspendedAt !== null,
        provider: {
            ...account,
            businessName: place?.businessName ?? provider.name,
            businessNameAr: place?.businessNameAr ?? provider.nameAr ?? null,
            city: place?.city ?? null,
            cityAr: place?.cityAr ?? null,
            area: place?.area ?? null,
            areaAr: place?.areaAr ?? null,
            avatar: toAvatarDto(avatar),
            ...(distanceKm !== undefined ? { distanceKm } : {}),
        },
        category: category ? toCategoryRef(category) : null,
        images: images.map(toImageDto),
        price: toAmount(s.price),
        rating: { average: ratingAvg === null ? null : Number(ratingAvg), count: ratingCount },
        createdAt: s.createdAt.toISOString(),
    };
}

const SORT_ORDER: Record<Exclude<ServiceSort, 'distance'>, Prisma.ServiceOrderByWithRelationInput[]> = {
    newest: [{ createdAt: 'desc' }, { id: 'asc' }],
    price: [{ price: 'asc' }, { id: 'asc' }],
    '-price': [{ price: 'desc' }, { id: 'asc' }],
    name: [{ name: 'asc' }, { id: 'asc' }],
    rating: [{ ratingAvg: { sort: 'desc', nulls: 'last' } }, { ratingCount: 'desc' }, { id: 'asc' }],
};

function priceFilter(min?: number, max?: number): Prisma.ServiceWhereInput {
    if (min === undefined && max === undefined) return {};
    return { price: { ...(min !== undefined ? { gte: min } : {}), ...(max !== undefined ? { lte: max } : {}) } };
}

/**
 * Filtering, sorting and paging happen in SQL; the sort key is whitelisted and tie-broken by id.
 * The text search is a substring match in both languages, normalised and served by trigram
 * indexes (see core/search.ts).
 * `near` keeps services of providers within `radiusKm` and adds the provider's `distanceKm`.
 */
export async function listServices(q: {
    q?: string;
    providerId?: string;
    minPrice?: number;
    maxPrice?: number;
    minRating?: number;
    maxDuration?: number;
    category?: string;
    instantConfirmation?: boolean;
    prepaid?: boolean;
    city?: string;
    area?: string;
    near?: Point;
    radiusKm: number;
    sort: ServiceSort;
    page: number;
    limit: number;
}) {
    const distances = q.near ? await nearbyProviders(q.near, q.radiusKm, q) : undefined;
    const place = placeFilter(q);
    const matching = q.q ? await serviceIdsMatching(q.q) : undefined;
    const where: Prisma.ServiceWhereInput = {
        isActive: true,
        provider: { isActive: true, role: Role.PROVIDER, ...(place ? { providerProfile: place } : {}) },
        AND: [
            ...(q.providerId ? [{ providerId: q.providerId }] : []),
            ...(distances ? [{ providerId: { in: [...distances.keys()] } }] : []),
            ...(matching ? [{ id: { in: matching } }] : []),
        ],
        ...priceFilter(q.minPrice, q.maxPrice),
        ...(q.minRating !== undefined ? { ratingAvg: { gte: q.minRating } } : {}),
        ...(q.maxDuration !== undefined ? { durationMin: { lte: q.maxDuration } } : {}),
        ...(q.category ? { category: { slug: q.category, isActive: true } } : {}),
        ...(q.instantConfirmation !== undefined ? { autoConfirm: q.instantConfirmation } : {}),
        ...(q.prepaid !== undefined ? { requiresPrepayment: q.prepaid } : {}),
    };
    if (q.sort === 'distance') {
        if (!distances) throw new Error('sort=distance without near'); // prevented by the query schema
        return pageByDistance(where, distances, q);
    }
    const [items, total] = await Promise.all([
        prisma.service.findMany({ where, select: serviceSelect, orderBy: SORT_ORDER[q.sort], ...offsetArgs(q) }),
        prisma.service.count({ where }),
    ]);
    return offsetPage(
        items.map((s) => toServiceDto(s, distances)),
        q,
        total,
    );
}

/**
 * Closest providers first, each provider's services by name. The per-provider counts (at most
 * MAX_NEARBY_PROVIDERS groups) locate the page, so only the providers on it are loaded.
 */
async function pageByDistance(
    where: Prisma.ServiceWhereInput,
    distances: Map<string, number>,
    q: { page: number; limit: number },
) {
    const counts = await prisma.service.groupBy({ by: ['providerId'], where, _count: { _all: true } });
    const countOf = new Map(counts.map((c) => [c.providerId, c._count._all]));
    const total = counts.reduce((n, c) => n + c._count._all, 0);
    const start = (q.page - 1) * q.limit;
    const end = start + q.limit;
    const windows: { providerId: string; skip: number; take: number }[] = [];
    let offset = 0;
    for (const providerId of distances.keys()) {
        if (offset >= end) break;
        const n = countOf.get(providerId) ?? 0;
        if (n > 0 && offset + n > start) {
            const skip = Math.max(0, start - offset);
            windows.push({ providerId, skip, take: Math.min(n, end - offset) - skip });
        }
        offset += n;
    }
    const rows = windows.length
        ? await prisma.service.findMany({
              where: { AND: [where, { providerId: { in: windows.map((w) => w.providerId) } }] },
              select: { ...serviceSelect, providerId: true },
              orderBy: [{ name: 'asc' }, { id: 'asc' }],
          })
        : [];
    const items = windows.flatMap((w) =>
        rows.filter((r) => r.providerId === w.providerId).slice(w.skip, w.skip + w.take),
    );
    return offsetPage(
        items.map(({ providerId: _p, ...s }) => toServiceDto(s, distances)),
        q,
        total,
    );
}

/** Active services are public; an archived one is visible only to its owner and admins. */
export async function getService(id: string, viewer?: Actor) {
    const s = await prisma.service.findUnique({ where: { id }, select: { ...serviceSelect, providerId: true } });
    const canSeeArchived = viewer && (viewer.role === Role.ADMIN || viewer.id === s?.providerId);
    if (!s || (!s.isActive && !canSeeArchived)) throw new NotFoundError('Service');
    const { providerId: _p, ...rest } = s;
    return toServiceDto(rest);
}

/** The caller's own services, including archived ones. */
export async function listOwnServices(actor: Actor, q: { page: number; limit: number; includeArchived: boolean }) {
    const where: Prisma.ServiceWhereInput = { providerId: actor.id, ...(q.includeArchived ? {} : { isActive: true }) };
    const [items, total] = await Promise.all([
        prisma.service.findMany({
            where,
            select: serviceSelect,
            orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
            ...offsetArgs(q),
        }),
        prisma.service.count({ where }),
    ]);
    return offsetPage(
        items.map((s) => toServiceDto(s)),
        q,
        total,
    );
}

export type ServiceInput = {
    name: string;
    nameAr?: string | null;
    description?: string | null;
    descriptionAr?: string | null;
    durationMin: number;
    bufferMin: number;
    price: number;
    currency: string;
    autoConfirm: boolean;
    cancellationCutoffHours: number;
    requiresPrepayment: boolean;
    categoryId?: string | null;
};

/** Prepaid services need a payment provider; with PAYMENTS_PROVIDER=none they can't be offered. */
function assertPaymentsAvailable(input: { requiresPrepayment?: boolean }) {
    if (input.requiresPrepayment && config.payments.provider === 'none') {
        throw new UnprocessableError('Online payments are not enabled on this server', 'PAYMENTS_DISABLED');
    }
}

export async function createService(actor: Actor, input: ServiceInput) {
    assertPaymentsAvailable(input);
    await assertActiveCategory(input.categoryId);
    // the owner is always the caller — never a providerId from the body (F-05, mass assignment)
    const s = await prisma.service.create({ data: { ...input, providerId: actor.id }, select: serviceSelect });
    return toServiceDto(s);
}

/** Owner-scoped lookup: a service owned by someone else is reported as not found (no existence leak). */
async function assertCanManage(actor: Actor, id: string) {
    const where = actor.role === Role.ADMIN ? { id } : { id, providerId: actor.id };
    const found = await prisma.service.findFirst({ where, select: { id: true } });
    if (!found) throw new NotFoundError('Service');
}

/**
 * A service unpublished by moderation (suspended) stays unpublished for its provider; an admin
 * publishing it again lifts the suspension.
 */
export async function updateService(actor: Actor, id: string, input: Partial<ServiceInput & { isActive: boolean }>) {
    assertPaymentsAvailable(input);
    await assertCanManage(actor, id);
    await assertActiveCategory(input.categoryId);
    const isAdmin = actor.role === Role.ADMIN;
    if (input.isActive === true) {
        const { suspendedAt } = await prisma.service.findUniqueOrThrow({
            where: { id },
            select: { suspendedAt: true },
        });
        if (suspendedAt && !isAdmin) {
            throw new ConflictError(
                'This service was unpublished after a report; contact support to publish it again',
                'SERVICE_SUSPENDED',
            );
        }
    }
    const s = await prisma.service.update({
        where: { id },
        data: { ...input, ...(input.isActive === true && isAdmin ? { suspendedAt: null } : {}) },
        select: serviceSelect,
    });
    return toServiceDto(s);
}

/**
 * Archives instead of deleting: the service disappears from the catalog and cannot be booked,
 * while its bookings, prices and reviews stay intact. Existing bookings are not affected.
 * Restore with PATCH { isActive: true }.
 */
export async function archiveService(actor: Actor, id: string) {
    await assertCanManage(actor, id);
    await prisma.service.update({ where: { id }, data: { isActive: false } });
}
