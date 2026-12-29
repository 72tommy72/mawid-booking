import { DateTime } from 'luxon';
import { z } from 'zod';
import { config } from '../../config/env';
import { clock } from '../../core/clock';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../../core/errors';
import { logger } from '../../core/logger';
import { prisma } from '../../core/prisma';
import { zLocalDate } from '../../core/schemas';
import { weekdayFromLuxon } from '../../core/time';
import { withTransaction } from '../../core/tx';
import type { Actor } from '../../core/types';
import { engagementEmail, engagementNotice } from '../../email/templates';
import { enqueue, type JobPayloads } from '../../jobs/queue';
import { getServiceSlots, loadBookableService } from '../availability/availability.service';
import { serviceStaffing } from '../availability/calendar';
import { dispatch } from '../notifications/delivery';

/**
 * Waiting lists for fully booked days. A customer joins the list of a service for a day (in the
 * provider's time zone); when time frees up on that day (a cancellation, a declined or expired
 * booking, a move, removed time off) and the service fits again, everyone waiting is told at once,
 * in the app and by email. Each entry notifies once; joining again re-arms it.
 */

/** Upcoming days a customer may wait for at once. */
export const MAX_WAITLIST_ENTRIES = 20;
/** Longest span of freed time scanned for waiting lists (a long time off removed). */
const MAX_DAYS_SCANNED = 31;

export const WaitlistBody = z.object({
    date: zLocalDate.meta({ description: "The day, in the provider's time zone" }),
});
export const WaitlistQuery = WaitlistBody;

export const WaitlistEntrySchema = z
    .object({
        id: z.uuid(),
        date: z.string().meta({ example: '2026-10-12' }),
        notifiedAt: z.iso.datetime().nullable().meta({ description: 'When you were told a time opened up' }),
        createdAt: z.iso.datetime(),
        service: z.object({
            id: z.uuid(),
            name: z.string(),
            isActive: z.boolean(),
            provider: z.object({ id: z.uuid(), name: z.string(), timezone: z.string() }),
        }),
    })
    .meta({ id: 'WaitlistEntry' });

const entryInclude = {
    service: {
        select: {
            id: true,
            name: true,
            isActive: true,
            provider: {
                select: { id: true, name: true, timezone: true, providerProfile: { select: { businessName: true } } },
            },
        },
    },
} as const;

type EntryRow = {
    id: string;
    date: string;
    notifiedAt: Date | null;
    createdAt: Date;
    service: {
        id: string;
        name: string;
        isActive: boolean;
        provider: { id: string; name: string; timezone: string; providerProfile: { businessName: string } | null };
    };
};

function toDto(e: EntryRow) {
    const p = e.service.provider;
    return {
        id: e.id,
        date: e.date,
        notifiedAt: e.notifiedAt?.toISOString() ?? null,
        createdAt: e.createdAt.toISOString(),
        service: {
            id: e.service.id,
            name: e.service.name,
            isActive: e.service.isActive,
            provider: { id: p.id, name: p.providerProfile?.businessName ?? p.name, timezone: p.timezone },
        },
    };
}

const todayIn = (timezone: string) => DateTime.fromJSDate(clock.now(), { zone: timezone }).toISODate()!;

export async function joinWaitlist(actor: Actor, serviceId: string, input: { date: string }) {
    const service = await loadBookableService(serviceId);
    if (service.providerId === actor.id) {
        throw new ForbiddenError('You cannot wait for your own service', 'OWN_SERVICE');
    }
    const tz = service.provider.timezone;
    const today = todayIn(tz);
    const last = DateTime.fromISO(today, { zone: tz }).plus({ days: config.booking.horizonDays }).toISODate()!;
    if (input.date < today || input.date > last) {
        throw new UnprocessableError(
            `Pick a day from today to ${config.booking.horizonDays} days ahead`,
            'DATE_OUT_OF_RANGE',
        );
    }
    const weekday = weekdayFromLuxon(DateTime.fromISO(input.date, { zone: tz }).weekday);
    // the provider, or for a service with staff anyone who performs it
    const { usesStaff, staff } = await serviceStaffing(serviceId);
    const works = usesStaff
        ? await prisma.staffWorkingHours.findFirst({
              where: { staffId: { in: staff.map((m) => m.id) }, weekday },
              select: { id: true },
          })
        : await prisma.workingHours.findFirst({
              where: { providerId: service.providerId, weekday },
              select: { id: true },
          });
    if (!works) throw new UnprocessableError('Nobody works on this day for this service', 'PROVIDER_NOT_WORKING');
    const { days } = await getServiceSlots(serviceId, { date: input.date, days: 1 });
    if ((days[0]?.slots.length ?? 0) > 0) {
        throw new ConflictError('This day still has free times; book one of them', 'SLOTS_AVAILABLE');
    }
    const waiting = await prisma.waitlistEntry.count({
        where: { customerId: actor.id, date: { gte: todayIn('UTC') }, notifiedAt: null },
    });
    if (waiting >= MAX_WAITLIST_ENTRIES) {
        throw new UnprocessableError(
            `You can wait for at most ${MAX_WAITLIST_ENTRIES} days at a time`,
            'WAITLIST_LIMIT',
        );
    }
    const entry = await prisma.waitlistEntry.upsert({
        where: { customerId_serviceId_date: { customerId: actor.id, serviceId, date: input.date } },
        create: { customerId: actor.id, serviceId, date: input.date, createdAt: clock.now() },
        // joining again after a notice re-arms the entry
        update: { notifiedAt: null },
        include: entryInclude,
    });
    return toDto(entry);
}

export async function leaveWaitlist(actor: Actor, serviceId: string, date: string) {
    await prisma.waitlistEntry.deleteMany({ where: { customerId: actor.id, serviceId, date } });
}

/** The caller's entries from yesterday on (any time zone's today), soonest first. */
export async function listMyWaitlist(actor: Actor) {
    const from = DateTime.fromJSDate(clock.now(), { zone: 'UTC' }).minus({ days: 1 }).toISODate()!;
    const rows = await prisma.waitlistEntry.findMany({
        where: { customerId: actor.id, date: { gte: from } },
        include: entryInclude,
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toDto);
}

// ---- notifying ------------------------------------------------------------------------------------

/** Called in the transaction that frees time on a provider's schedule. */
export async function slotFreed(
    db: Parameters<typeof enqueue>[0],
    providerId: string,
    from: Date,
    to: Date,
): Promise<void> {
    if (to.getTime() <= clock.now().getTime()) return; // the past frees nothing bookable
    await enqueue(db, 'waitlist.slot-freed', { providerId, from: from.toISOString(), to: to.toISOString() });
}

/** Local days of the provider touched by [from, to), today or later. */
function daysCovered(timezone: string, from: Date, to: Date): string[] {
    const today = todayIn(timezone);
    const days: string[] = [];
    let day = DateTime.fromJSDate(from, { zone: timezone }).startOf('day');
    const end = DateTime.fromJSDate(new Date(to.getTime() - 1), { zone: timezone }).startOf('day');
    while (day <= end && days.length < MAX_DAYS_SCANNED) {
        const iso = day.toISODate()!;
        if (iso >= today) days.push(iso);
        day = day.plus({ days: 1 });
    }
    return days;
}

/**
 * Job handler: for each waiting service of the freed days, checks that a slot really fits now and
 * tells everyone waiting. Safe to repeat: an entry is claimed (notifiedAt) in the same
 * transaction as its notices.
 */
export async function notifyWaitlist(payload: JobPayloads['waitlist.slot-freed']): Promise<number> {
    const provider = await prisma.user.findUnique({ where: { id: payload.providerId }, select: { timezone: true } });
    if (!provider) return 0;
    const days = daysCovered(provider.timezone, new Date(payload.from), new Date(payload.to));
    if (days.length === 0) return 0;
    const waiting = await prisma.waitlistEntry.findMany({
        where: { date: { in: days }, notifiedAt: null, service: { providerId: payload.providerId, isActive: true } },
        select: { serviceId: true, date: true },
        distinct: ['serviceId', 'date'],
    });
    let notified = 0;
    for (const { serviceId, date } of waiting) {
        let free = 0;
        try {
            const { days: slots } = await getServiceSlots(serviceId, { date, days: 1 });
            free = slots[0]?.slots.length ?? 0;
        } catch (err) {
            if (err instanceof NotFoundError) continue; // service or provider no longer bookable
            throw err;
        }
        if (free === 0) continue;
        notified += await withTransaction(async (tx) => {
            const now = clock.now();
            // the claim: only rows this job turned from waiting to notified are notified, so two
            // jobs for the same day (several cancellations at once) never tell anyone twice
            const claimed = await tx.$queryRaw<{ id: string }[]>`
                UPDATE "WaitlistEntry" SET "notifiedAt" = ${now}
                WHERE "serviceId" = ${serviceId} AND date = ${date} AND "notifiedAt" IS NULL
                RETURNING id`;
            if (claimed.length === 0) return 0;
            const entries = await tx.waitlistEntry.findMany({
                where: { id: { in: claimed.map((c) => c.id) } },
                include: {
                    customer: { select: { id: true, name: true, email: true, locale: true, isActive: true } },
                    service: { select: { name: true } },
                },
            });
            const reachable = entries.filter((e) => e.customer.isActive);
            await dispatch(
                tx,
                reachable.map((e) => {
                    const ctx = { path: `/services/${serviceId}?date=${date}`, serviceName: e.service.name, date };
                    return {
                        category: 'ACTIVITY' as const,
                        notification: {
                            userId: e.customer.id,
                            type: 'waitlist.slot-opened',
                            ...engagementNotice('waitlist.slot-opened', ctx, e.customer.locale),
                            data: { serviceId, date, waitlistEntryId: e.id },
                            sourceKey: `waitlist:${e.id}:${now.toISOString()}`,
                        },
                        email: engagementEmail('waitlist.slot-opened', e.customer, ctx),
                    };
                }),
            );
            return reachable.length;
        });
    }
    if (notified > 0) logger.info({ providerId: payload.providerId, notified }, 'waiting list notified');
    return notified;
}
