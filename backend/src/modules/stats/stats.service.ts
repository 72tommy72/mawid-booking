import { z } from 'zod';
import { ACTIVE_BOOKING_STATUSES } from '../bookings/booking.state';
import { clock } from '../../core/clock';
import { ValidationError } from '../../core/errors';
import { toAmount } from '../../core/money';
import { prisma } from '../../core/prisma';
import { zInstant } from '../../core/schemas';
import { ApplicationStatus, BookingStatus, type Prisma, Role } from '../../generated/prisma/client';

const DAY = 86_400_000;

/** Period of appointments (by start time), [from, to). Default: the last 30 days. Max one year. */
export const StatsQuery = z.object({
    from: zInstant.optional().meta({ description: 'Default: 30 days before `to`' }),
    to: zInstant.optional().meta({ description: 'Default: now' }),
});

export function resolvePeriod(q: { from?: Date; to?: Date }): { from: Date; to: Date } {
    const to = q.to ?? clock.now();
    const from = q.from ?? new Date(to.getTime() - 30 * DAY);
    if (from >= to) {
        throw new ValidationError([{ location: 'query', path: 'from', message: 'from must be before to' }]);
    }
    if (to.getTime() - from.getTime() > 366 * DAY) {
        throw new ValidationError([{ location: 'query', path: 'from', message: 'The period can be at most one year' }]);
    }
    return { from, to };
}

const BookingStatsSchema = z.object({
    total: z.number().int(),
    byStatus: z.record(z.string(), z.number().int()).meta({ example: { CONFIRMED: 12, COMPLETED: 40 } }),
    cancellationRate: z.number().nullable().meta({ description: 'Cancelled ÷ all bookings in the period (0–1)' }),
    noShowRate: z.number().nullable().meta({ description: 'No-shows ÷ (completed + no-shows) (0–1)' }),
    revenue: z
        .array(z.object({ currency: z.string(), amount: z.number() }))
        .meta({ description: 'Sum of completed bookings, per currency' }),
});

const period = z.object({ from: z.iso.datetime(), to: z.iso.datetime() });

export const AdminStatsSchema = z
    .object({
        period,
        bookings: BookingStatsSchema,
        users: z.object({
            total: z.number().int(),
            byRole: z.record(z.string(), z.number().int()),
            newInPeriod: z.number().int(),
            inactive: z.number().int(),
        }),
        pendingProviderApplications: z.number().int(),
        topProviders: z.array(
            z.object({
                id: z.uuid(),
                name: z.string(),
                bookings: z.number().int().meta({ description: 'Confirmed or completed in the period' }),
            }),
        ),
    })
    .meta({ id: 'AdminStats' });

export const ProviderStatsSchema = z
    .object({
        period,
        bookings: BookingStatsSchema,
        upcoming: z.object({
            next7Days: z.number().int().meta({ description: 'Pending or confirmed, starting in the next 7 days' }),
            awaitingConfirmation: z.number().int().meta({ description: 'All future pending bookings' }),
        }),
        rating: z.object({ average: z.number().nullable(), count: z.number().int() }),
        topServices: z.array(z.object({ id: z.uuid(), name: z.string(), bookings: z.number().int() })),
    })
    .meta({ id: 'ProviderStats' });

const ratio = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 10_000) / 10_000 : null);

/** One GROUP BY for the counts and one for revenue — no rows are loaded into the process. */
async function bookingStats(where: Prisma.BookingWhereInput) {
    const [byStatusRows, revenueRows] = await Promise.all([
        prisma.booking.groupBy({ by: ['status'], where, _count: { _all: true } }),
        prisma.booking.groupBy({
            by: ['currency'],
            where: { ...where, status: BookingStatus.COMPLETED },
            _sum: { priceAmount: true },
            orderBy: { currency: 'asc' },
        }),
    ]);
    const byStatus = Object.fromEntries(Object.values(BookingStatus).map((s) => [s, 0])) as Record<
        BookingStatus,
        number
    >;
    for (const row of byStatusRows) byStatus[row.status] = row._count._all;
    const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
    return {
        total,
        byStatus,
        cancellationRate: ratio(byStatus.CANCELLED, total),
        noShowRate: ratio(byStatus.NO_SHOW, byStatus.COMPLETED + byStatus.NO_SHOW),
        revenue: revenueRows.map((r) => ({ currency: r.currency, amount: toAmount(r._sum.priceAmount ?? 0) })),
    };
}

const inPeriod = (q: { from: Date; to: Date }) => ({ startAt: { gte: q.from, lt: q.to } });

export async function adminStats(query: { from?: Date; to?: Date }) {
    const q = resolvePeriod(query);
    const [bookings, byRoleRows, newInPeriod, inactive, pendingProviderApplications, top] = await Promise.all([
        bookingStats(inPeriod(q)),
        prisma.user.groupBy({ by: ['role'], _count: { _all: true } }),
        prisma.user.count({ where: { createdAt: { gte: q.from, lt: q.to } } }),
        prisma.user.count({ where: { isActive: false } }),
        prisma.providerApplication.count({ where: { status: ApplicationStatus.PENDING } }),
        prisma.booking.groupBy({
            by: ['providerId'],
            where: { ...inPeriod(q), status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] } },
            _count: { _all: true },
            orderBy: [{ _count: { providerId: 'desc' } }, { providerId: 'asc' }],
            take: 5,
        }),
    ]);
    const names = new Map(
        (
            await prisma.user.findMany({
                where: { id: { in: top.map((t) => t.providerId) } },
                select: { id: true, name: true },
            })
        ).map((u) => [u.id, u.name]),
    );
    const byRole = Object.fromEntries(Object.values(Role).map((r) => [r, 0])) as Record<Role, number>;
    for (const row of byRoleRows) byRole[row.role] = row._count._all;
    return {
        period: { from: q.from.toISOString(), to: q.to.toISOString() },
        bookings,
        users: { total: Object.values(byRole).reduce((a, b) => a + b, 0), byRole, newInPeriod, inactive },
        pendingProviderApplications,
        topProviders: top.map((t) => ({
            id: t.providerId,
            name: names.get(t.providerId) ?? '',
            bookings: t._count._all,
        })),
    };
}

export async function providerStats(providerId: string, query: { from?: Date; to?: Date }) {
    const q = resolvePeriod(query);
    const now = clock.now();
    const active = { in: ACTIVE_BOOKING_STATUSES };
    const [bookings, next7Days, awaitingConfirmation, rating, top] = await Promise.all([
        bookingStats({ providerId, ...inPeriod(q) }),
        prisma.booking.count({
            where: { providerId, status: active, startAt: { gte: now, lt: new Date(now.getTime() + 7 * DAY) } },
        }),
        prisma.booking.count({ where: { providerId, status: BookingStatus.PENDING, startAt: { gte: now } } }),
        prisma.service.aggregate({
            where: { providerId, isActive: true },
            _sum: { ratingSum: true, ratingCount: true },
        }),
        prisma.booking.groupBy({
            by: ['serviceId'],
            where: {
                providerId,
                ...inPeriod(q),
                status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] },
            },
            _count: { _all: true },
            orderBy: [{ _count: { serviceId: 'desc' } }, { serviceId: 'asc' }],
            take: 5,
        }),
    ]);
    const serviceNames = new Map(
        (
            await prisma.service.findMany({
                where: { id: { in: top.map((t) => t.serviceId) } },
                select: { id: true, name: true },
            })
        ).map((s) => [s.id, s.name]),
    );
    const count = rating._sum.ratingCount ?? 0;
    const sum = rating._sum.ratingSum ?? 0;
    return {
        period: { from: q.from.toISOString(), to: q.to.toISOString() },
        bookings,
        upcoming: { next7Days, awaitingConfirmation },
        rating: { average: count ? Math.round((sum / count) * 100) / 100 : null, count },
        topServices: top.map((t) => ({
            id: t.serviceId,
            name: serviceNames.get(t.serviceId) ?? '',
            bookings: t._count._all,
        })),
    };
}
