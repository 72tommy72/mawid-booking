import { DateTime } from 'luxon';
import { config } from '../../config/env';
import { clock } from '../../core/clock';
import { NotFoundError, UnauthorizedError, UnprocessableError } from '../../core/errors';
import { prisma } from '../../core/prisma';
import { Role } from '../../generated/prisma/client';
import { busyIntervals, type Calendar, calendarHours, serviceStaffing } from './calendar';
import { type DaySlots, generateSlots } from './slots';

export async function loadBookableService(serviceId: string) {
    const service = await prisma.service.findFirst({
        where: { id: serviceId, isActive: true, provider: { isActive: true, role: Role.PROVIDER } },
        include: { provider: { select: { id: true, name: true, timezone: true } } },
    });
    if (!service) throw new NotFoundError('Service');
    return service;
}

/**
 * The booking being moved, when slots are requested for rescheduling: its own time must not count
 * as busy, and the slots use its booked duration and buffer. Visible to its customer, its
 * provider and admins only (anyone else gets 404, like GET /bookings/:id).
 */
async function bookingBeingMoved(bookingId: string, serviceId: string, viewer: Express.AuthUser) {
    const where =
        viewer.role === Role.ADMIN
            ? { id: bookingId }
            : { id: bookingId, OR: [{ customerId: viewer.id }, { providerId: viewer.id }] };
    const b = await prisma.booking.findFirst({
        where,
        select: { id: true, serviceId: true, staffId: true, startAt: true, endAt: true, blockedUntil: true },
    });
    if (!b) throw new NotFoundError('Booking');
    if (b.serviceId !== serviceId) {
        throw new UnprocessableError('The booking is for a different service', 'WRONG_SERVICE');
    }
    return {
        id: b.id,
        staffId: b.staffId,
        durationMin: (b.endAt.getTime() - b.startAt.getTime()) / 60_000,
        bufferMin: (b.blockedUntil.getTime() - b.endAt.getTime()) / 60_000,
    };
}

type Slot = DaySlots['slots'][number] & { staffIds?: string[] };

/**
 * Free start times of a service. Without staff: the provider's calendar. With staff: every staff
 * member who performs it (or the one asked for), merged — each slot lists who is free then.
 * Rescheduling looks at the booking's staff member unless another one is asked for.
 */
export async function getServiceSlots(
    serviceId: string,
    q: { date?: string; days: number; forBooking?: string; staffId?: string },
    viewer?: Express.AuthUser,
) {
    if (q.forBooking && !viewer) throw new UnauthorizedError('Sign in to reschedule a booking');
    const service = await loadBookableService(serviceId);
    const moving = q.forBooking && viewer ? await bookingBeingMoved(q.forBooking, serviceId, viewer) : null;
    const durationMin = moving?.durationMin ?? service.durationMin;
    const bufferMin = moving?.bufferMin ?? service.bufferMin;
    const tz = service.provider.timezone;
    const now = clock.now();
    const fromDate = q.date ?? DateTime.fromJSDate(now, { zone: tz }).toISODate()!;
    const rangeStart = DateTime.fromISO(fromDate, { zone: tz }).startOf('day');
    const rangeEnd = rangeStart.plus({ days: q.days });

    const { usesStaff, staff } = await serviceStaffing(service.id);
    const only = q.staffId ?? moving?.staffId ?? undefined;
    if (only && !staff.some((s) => s.id === only)) throw new NotFoundError('Staff member');
    // a staff service with nobody active right now has no times (one calendar without hours)
    const calendars: Calendar[] = usesStaff
        ? staff.filter((s) => !only || s.id === only).map((s) => ({ providerId: service.providerId, staffId: s.id }))
        : [{ providerId: service.providerId, staffId: null }];

    const perCalendar = await Promise.all(
        calendars.map(async (cal) => {
            const [workingHours, busy] = await Promise.all([
                calendarHours(cal),
                busyIntervals(cal, rangeStart.toJSDate(), rangeEnd.plus({ hours: 12 }).toJSDate(), moving?.id),
            ]);
            const days = generateSlots({
                timezone: tz,
                fromDate,
                days: q.days,
                workingHours,
                busy,
                durationMin,
                bufferMin,
                stepMin: config.booking.slotStepMinutes,
                notBefore: new Date(now.getTime() + config.booking.minLeadMinutes * 60_000),
                notAfter: new Date(now.getTime() + config.booking.horizonDays * 86_400_000),
            });
            return { staffId: cal.staffId, days };
        }),
    );

    let days: { date: string; slots: Slot[] }[];
    const [solo] = perCalendar;
    if (!usesStaff) {
        days = solo ? solo.days : [];
    } else if (perCalendar.length === 0) {
        days = generateSlots({
            timezone: tz,
            fromDate,
            days: q.days,
            workingHours: [],
            busy: [],
            durationMin,
            bufferMin,
            stepMin: config.booking.slotStepMinutes,
            notBefore: now,
            notAfter: now,
        });
    } else {
        // one list per day: the union of everyone's times, with who is free at each
        const merged = new Map<string, Map<string, Slot>>();
        for (const { staffId, days: calendarDays } of perCalendar) {
            for (const day of calendarDays) {
                const slots = merged.get(day.date) ?? new Map<string, Slot>();
                merged.set(day.date, slots);
                for (const slot of day.slots) {
                    const existing = slots.get(slot.startAt);
                    if (existing) existing.staffIds!.push(staffId!);
                    else slots.set(slot.startAt, { ...slot, staffIds: [staffId!] });
                }
            }
        }
        days = [...merged.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, slots]) => ({
                date,
                slots: [...slots.values()].sort((a, b) => a.startAt.localeCompare(b.startAt)),
            }));
    }
    return {
        serviceId: service.id,
        providerId: service.providerId,
        timezone: tz,
        durationMin,
        staff,
        days,
    };
}
