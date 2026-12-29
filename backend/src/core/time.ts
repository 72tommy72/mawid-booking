import { IANAZone } from 'luxon';
import { z } from 'zod';
import { Weekday } from '../generated/prisma/enums';

export const zTimezone = z
    .string()
    .refine((tz) => IANAZone.isValidZone(tz), 'Unknown IANA time zone')
    .meta({ example: 'Africa/Cairo' });

/** "09:30" -> 570, "24:00" -> 1440 */
export function toMinutes(hhmm: string): number {
    const [h = 0, m = 0] = hhmm.split(':').map(Number);
    return h * 60 + m;
}

/** 570 -> "09:30" */
export function toHHmm(minutes: number): string {
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Luxon weekday (1 = Monday … 7 = Sunday) <-> Weekday enum */
const BY_LUXON: Record<number, Weekday> = {
    1: Weekday.MONDAY,
    2: Weekday.TUESDAY,
    3: Weekday.WEDNESDAY,
    4: Weekday.THURSDAY,
    5: Weekday.FRIDAY,
    6: Weekday.SATURDAY,
    7: Weekday.SUNDAY,
};
export function weekdayFromLuxon(n: number): Weekday {
    const day = BY_LUXON[n];
    if (!day) throw new RangeError(`Invalid ISO weekday ${n}`);
    return day;
}

export const WEEK_ORDER: Weekday[] = [
    Weekday.SUNDAY,
    Weekday.MONDAY,
    Weekday.TUESDAY,
    Weekday.WEDNESDAY,
    Weekday.THURSDAY,
    Weekday.FRIDAY,
    Weekday.SATURDAY,
];
