import { clock } from '../../core/clock';
import { prisma } from '../../core/prisma';
import type { Tx } from '../../core/types';
import type { Weekday } from '../../generated/prisma/enums';
import { holdingTime } from '../bookings/booking.holds';
import type { Interval } from './slots';

/**
 * A calendar is whose time a booking takes: a staff member's, or the provider's own when the
 * service has no staff. Each calendar has its weekly hours and time off; the provider's time off
 * (a holiday, a closure) applies to every calendar of the provider. The database prevents double
 * booking per calendar (exclusion constraint on COALESCE(staffId, providerId)).
 */
export interface Calendar {
    providerId: string;
    /** null: the provider's own calendar */
    staffId: string | null;
}

type Db = Tx | typeof prisma;

export async function calendarHours(
    cal: Calendar,
    weekday?: Weekday,
    db: Db = prisma,
): Promise<{ weekday: Weekday; startMinute: number; endMinute: number }[]> {
    return cal.staffId
        ? db.staffWorkingHours.findMany({ where: { staffId: cal.staffId, ...(weekday ? { weekday } : {}) } })
        : db.workingHours.findMany({ where: { providerId: cal.providerId, ...(weekday ? { weekday } : {}) } });
}

/** Whether time off of the provider (or of the staff member) touches [from, to). */
export async function hasTimeOff(cal: Calendar, from: Date, to: Date, db: Db = prisma): Promise<boolean> {
    const [own, staff] = await Promise.all([
        db.timeOff.findFirst({
            where: { providerId: cal.providerId, startAt: { lt: to }, endAt: { gt: from } },
            select: { id: true },
        }),
        cal.staffId
            ? db.staffTimeOff.findFirst({
                  where: { staffId: cal.staffId, startAt: { lt: to }, endAt: { gt: from } },
                  select: { id: true },
              })
            : null,
    ]);
    return own !== null || staff !== null;
}

/** The bookings that hold time on this calendar. */
export const calendarBookings = (cal: Calendar) => ({ providerId: cal.providerId, staffId: cal.staffId });

/** Busy intervals of a calendar in [from, to): time off + bookings that hold time (incl. buffer). */
export async function busyIntervals(
    cal: Calendar,
    from: Date,
    to: Date,
    excludeBookingId?: string,
): Promise<Interval[]> {
    const [timeOff, staffTimeOff, bookings] = await Promise.all([
        prisma.timeOff.findMany({
            where: { providerId: cal.providerId, startAt: { lt: to }, endAt: { gt: from } },
            select: { startAt: true, endAt: true },
        }),
        cal.staffId
            ? prisma.staffTimeOff.findMany({
                  where: { staffId: cal.staffId, startAt: { lt: to }, endAt: { gt: from } },
                  select: { startAt: true, endAt: true },
              })
            : [],
        prisma.booking.findMany({
            where: {
                ...calendarBookings(cal),
                ...holdingTime(clock.now()),
                startAt: { lt: to },
                blockedUntil: { gt: from },
                ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
            },
            select: { startAt: true, blockedUntil: true },
        }),
    ]);
    return [
        ...timeOff.map((t) => ({ start: t.startAt, end: t.endAt })),
        ...staffTimeOff.map((t) => ({ start: t.startAt, end: t.endAt })),
        ...bookings.map((b) => ({ start: b.startAt, end: b.blockedUntil })),
    ];
}

/**
 * Who performs a service. A service assigned to staff (even if they are all inactive right now)
 * is a staff service: only its active staff can take it, and with nobody active it has no times.
 * A service assigned to nobody is the provider's own.
 */
export async function serviceStaffing(
    serviceId: string,
    db: Db = prisma,
): Promise<{ usesStaff: boolean; staff: { id: string; name: string }[] }> {
    const rows = await db.staffMember.findMany({
        where: { services: { some: { serviceId } } },
        select: { id: true, name: true, isActive: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return {
        usesStaff: rows.length > 0,
        staff: rows.filter((r) => r.isActive).map(({ id, name }) => ({ id, name })),
    };
}
