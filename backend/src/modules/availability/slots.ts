import { DateTime } from 'luxon';
import { toHHmm, weekdayFromLuxon } from '../../core/time';
import type { Weekday } from '../../generated/prisma/enums';

export interface Interval {
    start: Date;
    end: Date;
}

export interface SlotInput {
    timezone: string;
    /** First local date (YYYY-MM-DD) in the provider time zone. */
    fromDate: string;
    days: number;
    workingHours: { weekday: Weekday; startMinute: number; endMinute: number }[];
    /** Time off and active bookings (booking intervals already include their buffer). */
    busy: Interval[];
    durationMin: number;
    bufferMin: number;
    stepMin: number;
    /** Earliest allowed start (now + lead time). */
    notBefore: Date;
    /** Latest allowed start (booking horizon). */
    notAfter: Date;
}

export interface DaySlots {
    date: string;
    slots: { startAt: string; endAt: string; start: string }[];
}

/** Local wall-clock minute of a day as an instant. DST gaps resolve forward, as Luxon does. */
function localInstant(day: DateTime, minute: number): DateTime {
    if (minute >= 1440) return day.plus({ days: 1 }).startOf('day');
    return day.set({ hour: Math.floor(minute / 60), minute: minute % 60, second: 0, millisecond: 0 });
}

const overlaps = (aStart: number, aEnd: number, b: Interval) => aStart < b.end.getTime() && b.start.getTime() < aEnd;

/**
 * Bookable start times: working windows minus busy intervals, on a fixed grid.
 * A slot occupies [start, start + duration) inside a working window, and blocks
 * [start, start + duration + buffer), which must not touch any busy interval —
 * the same rule the database exclusion constraint enforces.
 */
export function generateSlots(input: SlotInput): DaySlots[] {
    const stepMs = input.stepMin * 60_000;
    const durationMs = input.durationMin * 60_000;
    const blockedMs = (input.durationMin + input.bufferMin) * 60_000;
    const first = DateTime.fromISO(input.fromDate, { zone: input.timezone }).startOf('day');
    const result: DaySlots[] = [];

    for (let d = 0; d < input.days; d++) {
        const day = first.plus({ days: d });
        const weekday = weekdayFromLuxon(day.weekday);
        const windows = input.workingHours
            .filter((w) => w.weekday === weekday)
            .sort((a, b) => a.startMinute - b.startMinute);
        const slots: DaySlots['slots'] = [];

        for (const w of windows) {
            const windowStart = localInstant(day, w.startMinute).toMillis();
            const windowEnd = localInstant(day, w.endMinute).toMillis();
            for (let t = windowStart; t + durationMs <= windowEnd; t += stepMs) {
                if (t < input.notBefore.getTime() || t > input.notAfter.getTime()) continue;
                if (input.busy.some((b) => overlaps(t, t + blockedMs, b))) continue;
                const local = DateTime.fromMillis(t, { zone: input.timezone });
                slots.push({
                    startAt: new Date(t).toISOString(),
                    endAt: new Date(t + durationMs).toISOString(),
                    start: toHHmm(local.hour * 60 + local.minute),
                });
            }
        }
        result.push({ date: day.toISODate()!, slots });
    }
    return result;
}
