import { clock } from '../../core/clock';
import { ACTIVE_BOOKING_STATUSES } from '../bookings/booking.state';
import { NotFoundError, ValidationError } from '../../core/errors';
import { offsetArgs, offsetPage } from '../../core/pagination';
import { prisma } from '../../core/prisma';
import { withTransaction } from '../../core/tx';
import { slotFreed } from '../waitlist/waitlist.service';
import { toHHmm, toMinutes, WEEK_ORDER } from '../../core/time';
import { type Prisma, Role, type TimeOff, type Weekday } from '../../generated/prisma/client';
import { nearbyProviders, type Point } from '../../core/geo';
import { avatarSelect, toAvatarDto } from '../../media/dto';
import { placeFilter, profileSelect, toProfileDto } from './provider-profile';
import { providerIdsMatching } from '../../core/search';
import type { ProviderSort } from './providers.schemas';

const providerSelect = {
    id: true,
    name: true,
    nameAr: true,
    timezone: true,
    createdAt: true,
    providerProfile: { select: profileSelect },
    avatar: { select: avatarSelect },
} satisfies Prisma.UserSelect;

type ProviderRow = Prisma.UserGetPayload<{ select: typeof providerSelect }>;

async function findActiveProvider(id: string) {
    const provider = await prisma.user.findFirst({
        where: { id, role: Role.PROVIDER, isActive: true },
        select: providerSelect,
    });
    if (!provider) throw new NotFoundError('Provider');
    return provider;
}

/** Service counts and the review-weighted rating over each provider's active services. */
async function providerStats(ids: string[]) {
    const groups = await prisma.service.groupBy({
        by: ['providerId'],
        where: { providerId: { in: ids }, isActive: true },
        _count: { _all: true },
        _sum: { ratingSum: true, ratingCount: true },
    });
    return new Map(
        groups.map((g) => {
            const count = g._sum.ratingCount ?? 0;
            const sum = g._sum.ratingSum ?? 0;
            return [
                g.providerId,
                {
                    servicesCount: g._count._all,
                    rating: { average: count ? Math.round((sum / count) * 100) / 100 : null, count },
                },
            ];
        }),
    );
}

function toProviderDto(
    p: ProviderRow,
    stats: Awaited<ReturnType<typeof providerStats>>,
    distances?: Map<string, number>,
) {
    const distanceKm = distances?.get(p.id);
    return {
        id: p.id,
        name: p.name,
        nameAr: p.nameAr,
        timezone: p.timezone,
        memberSince: p.createdAt.toISOString(),
        ...toProfileDto(p.providerProfile, p.name),
        avatar: toAvatarDto(p.avatar),
        ...(stats.get(p.id) ?? { servicesCount: 0, rating: { average: null, count: 0 } }),
        ...(distanceKm !== undefined ? { distanceKm } : {}),
    };
}

/** `viewerId`: a signed-in caller learns whether the provider is in their favorites. */
export async function getProvider(id: string, viewerId?: string) {
    const provider = await findActiveProvider(id);
    const dto = toProviderDto(provider, await providerStats([id]));
    if (!viewerId) return dto;
    const favorite = await prisma.favorite.findUnique({
        where: { userId_providerId: { userId: viewerId, providerId: id } },
        select: { userId: true },
    });
    return { ...dto, isFavorite: favorite !== null };
}

/** Public profiles of active providers, in the order of `ids` (unknown or inactive ones are skipped). */
export async function providersByIds(ids: string[]) {
    if (ids.length === 0) return [];
    const rows = await prisma.user.findMany({
        where: { id: { in: ids }, role: Role.PROVIDER, isActive: true },
        select: providerSelect,
    });
    const stats = await providerStats(rows.map((r) => r.id));
    const byId = new Map(rows.map((r) => [r.id, toProviderDto(r, stats)]));
    return ids.flatMap((id) => byId.get(id) ?? []);
}

/**
 * Active providers offering at least one active service. Name search uses the trigram index;
 * `near` keeps providers whose map pin is within `radiusKm` and adds `distanceKm`.
 */
export async function listProviders(q: {
    q?: string;
    category?: string;
    city?: string;
    area?: string;
    near?: Point;
    radiusKm: number;
    sort: ProviderSort;
    page: number;
    limit: number;
}) {
    const distances = q.near ? await nearbyProviders(q.near, q.radiusKm, q) : undefined;
    const place = placeFilter(q);
    const matching = q.q ? await providerIdsMatching(q.q) : undefined;
    const where: Prisma.UserWhereInput = {
        role: Role.PROVIDER,
        isActive: true,
        services: {
            some: { isActive: true, ...(q.category ? { category: { slug: q.category, isActive: true } } : {}) },
        },
        // the text search and the radius search both narrow by id, so they are ANDed, not overwritten
        AND: [
            ...(matching ? [{ id: { in: matching } }] : []),
            ...(distances ? [{ id: { in: [...distances.keys()] } }] : []),
        ],
        ...(place ? { providerProfile: place } : {}),
    };

    let rows: ProviderRow[];
    let total: number;
    if (q.sort === 'distance' && distances) {
        // at most MAX_NEARBY_PROVIDERS candidates: filter in SQL, order by distance here
        const matching = new Set((await prisma.user.findMany({ where, select: { id: true } })).map((r) => r.id));
        const ordered = [...distances.keys()].filter((id) => matching.has(id));
        const pageIds = ordered.slice((q.page - 1) * q.limit, q.page * q.limit);
        const found = await prisma.user.findMany({ where: { id: { in: pageIds } }, select: providerSelect });
        const byId = new Map(found.map((r) => [r.id, r]));
        rows = pageIds.flatMap((id) => byId.get(id) ?? []);
        total = ordered.length;
    } else {
        [rows, total] = await Promise.all([
            prisma.user.findMany({
                where,
                select: providerSelect,
                orderBy: [{ providerProfile: { businessName: 'asc' } }, { name: 'asc' }, { id: 'asc' }],
                ...offsetArgs(q),
            }),
            prisma.user.count({ where }),
        ]);
    }
    const stats = await providerStats(rows.map((r) => r.id));
    return offsetPage(
        rows.map((r) => toProviderDto(r, stats, distances)),
        q,
        total,
    );
}

export async function getWorkingHours(providerId: string) {
    const provider = await findActiveProvider(providerId);
    const rows = await prisma.workingHours.findMany({ where: { providerId } });
    return { timezone: provider.timezone, hours: toHoursDto(rows) };
}

/** Weekly windows from "HH:mm" pairs; overlaps on the same day are reported per window (400). */
export function toWindows(hours: { weekday: Weekday; start: string; end: string }[]) {
    const windows = hours.map((h, index) => ({
        index,
        weekday: h.weekday,
        startMinute: toMinutes(h.start),
        endMinute: toMinutes(h.end),
    }));
    const issues: { location: string; path: string; message: string }[] = [];
    for (const a of windows)
        for (const b of windows)
            if (
                a.index < b.index &&
                a.weekday === b.weekday &&
                a.startMinute < b.endMinute &&
                b.startMinute < a.endMinute
            )
                issues.push({
                    location: 'body',
                    path: `hours.${b.index}`,
                    message: `overlaps hours.${a.index} on ${a.weekday}`,
                });
    if (issues.length) throw new ValidationError(issues, 'Working hours overlap');
    return windows.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute }));
}

/** Rows as "HH:mm" windows in week order (WEEK_ORDER). */
export function toHoursDto(rows: { weekday: Weekday; startMinute: number; endMinute: number }[]) {
    return [...rows]
        .sort((a, b) => WEEK_ORDER.indexOf(a.weekday) - WEEK_ORDER.indexOf(b.weekday) || a.startMinute - b.startMinute)
        .map((r) => ({ weekday: r.weekday, start: toHHmm(r.startMinute), end: toHHmm(r.endMinute) }));
}

/** Replaces the whole weekly schedule atomically. Overlaps are reported per window (400). */
export async function replaceWorkingHours(
    providerId: string,
    input: { timezone?: string; hours: { weekday: Weekday; start: string; end: string }[] },
) {
    const windows = toWindows(input.hours);
    await prisma.$transaction([
        ...(input.timezone
            ? [prisma.user.update({ where: { id: providerId }, data: { timezone: input.timezone } })]
            : []),
        prisma.workingHours.deleteMany({ where: { providerId } }),
        prisma.workingHours.createMany({ data: windows.map((w) => ({ providerId, ...w })) }),
    ]);
    return getWorkingHours(providerId);
}

const toTimeOffDto = (t: TimeOff) => ({
    id: t.id,
    startAt: t.startAt.toISOString(),
    endAt: t.endAt.toISOString(),
    reason: t.reason,
    createdAt: t.createdAt.toISOString(),
});

export async function listTimeOff(providerId: string, q: { from?: Date; to?: Date }) {
    const from = q.from ?? clock.now();
    const rows = await prisma.timeOff.findMany({
        where: { providerId, endAt: { gt: from }, ...(q.to ? { startAt: { lt: q.to } } : {}) },
        orderBy: { startAt: 'asc' },
        take: 200,
    });
    return rows.map(toTimeOffDto);
}

export async function createTimeOff(providerId: string, input: { startAt: Date; endAt: Date; reason?: string }) {
    const row = await prisma.timeOff.create({ data: { providerId, ...input } });
    // existing appointments are not cancelled silently; the provider decides what to do with them
    const overlapping = await prisma.booking.findMany({
        where: {
            providerId,
            status: { in: ACTIVE_BOOKING_STATUSES },
            startAt: { lt: input.endAt },
            endAt: { gt: input.startAt },
        },
        select: { id: true, startAt: true, status: true },
        orderBy: { startAt: 'asc' },
    });
    return {
        ...toTimeOffDto(row),
        overlappingBookings: overlapping.map((b) => ({ id: b.id, startAt: b.startAt.toISOString(), status: b.status })),
    };
}

/** Removing time off frees that time: the waiting lists of those days hear about it. */
export async function deleteTimeOff(providerId: string, id: string) {
    await withTransaction(async (tx) => {
        const row = await tx.timeOff.findFirst({ where: { id, providerId } });
        if (!row) throw new NotFoundError('Time off');
        await tx.timeOff.delete({ where: { id } });
        await slotFreed(tx, providerId, row.startAt, row.endAt);
    });
}
