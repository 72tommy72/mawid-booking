import { generateSlots, type SlotInput } from '../src/modules/availability/slots';
import { Weekday } from '../src/generated/prisma/client';

const base: SlotInput = {
    timezone: 'Africa/Cairo',
    fromDate: '2030-01-07', // a Monday; Cairo is UTC+2 in winter
    days: 1,
    workingHours: [{ weekday: Weekday.MONDAY, startMinute: 9 * 60, endMinute: 11 * 60 }],
    busy: [],
    durationMin: 30,
    bufferMin: 0,
    stepMin: 30,
    notBefore: new Date('2000-01-01T00:00:00Z'),
    notAfter: new Date('2100-01-01T00:00:00Z'),
};
const starts = (input: Partial<SlotInput>) =>
    generateSlots({ ...base, ...input }).flatMap((d) => d.slots.map((s) => s.start));

describe('generateSlots (P2-4)', () => {
    it('fills working windows on the grid, in local time, with UTC instants', () => {
        const [day] = generateSlots(base);
        expect(day.date).toBe('2030-01-07');
        expect(day.slots.map((s) => s.start)).toEqual(['09:00', '09:30', '10:00', '10:30']);
        expect(day.slots[0]).toEqual({
            start: '09:00',
            startAt: '2030-01-07T07:00:00.000Z',
            endAt: '2030-01-07T07:30:00.000Z',
        });
    });

    it('a slot must fit entirely inside a window', () => {
        expect(starts({ durationMin: 45 })).toEqual(['09:00', '09:30', '10:00']);
        expect(starts({ durationMin: 150 })).toEqual([]);
    });

    it('supports split days (breaks) and days without hours', () => {
        const workingHours = [
            { weekday: Weekday.MONDAY, startMinute: 9 * 60, endMinute: 10 * 60 },
            { weekday: Weekday.MONDAY, startMinute: 14 * 60, endMinute: 15 * 60 },
        ];
        expect(starts({ workingHours })).toEqual(['09:00', '09:30', '14:00', '14:30']);
        const [mon, tue] = generateSlots({ ...base, workingHours, days: 2 });
        expect(mon.slots).toHaveLength(4);
        expect(tue).toEqual({ date: '2030-01-08', slots: [] });
    });

    it('removes slots that overlap time off or bookings (booking intervals include their buffer)', () => {
        const busy = [
            { start: new Date('2030-01-07T07:30:00Z'), end: new Date('2030-01-07T08:00:00Z') }, // 09:30–10:00 local
        ];
        expect(starts({ busy })).toEqual(['09:00', '10:00', '10:30']);
    });

    it("the new slot's own buffer must not run into the next booking", () => {
        const busy = [{ start: new Date('2030-01-07T08:00:00Z'), end: new Date('2030-01-07T08:30:00Z') }]; // 10:00–10:30
        expect(starts({ busy, bufferMin: 10 })).toEqual(['09:00', '10:30']); // 09:30 + 30 + 10 > 10:00
    });

    it('respects lead time and horizon', () => {
        expect(starts({ notBefore: new Date('2030-01-07T07:45:00Z') })).toEqual(['10:00', '10:30']);
        expect(starts({ notAfter: new Date('2030-01-07T07:30:00Z') })).toEqual(['09:00', '09:30']);
    });

    it('handles a DST spring-forward day correctly (Europe/Berlin, 2030-03-31, 02:00 → 03:00)', () => {
        const [day] = generateSlots({
            ...base,
            timezone: 'Europe/Berlin',
            fromDate: '2030-03-31', // Sunday
            workingHours: [{ weekday: Weekday.SUNDAY, startMinute: 60, endMinute: 5 * 60 }], // 01:00–05:00 local = 3 real hours
            stepMin: 60,
            durationMin: 60,
        });
        expect(day.slots.map((s) => s.start)).toEqual(['01:00', '03:00', '04:00']);
        expect(day.slots.map((s) => s.startAt)).toEqual([
            '2030-03-31T00:00:00.000Z',
            '2030-03-31T01:00:00.000Z',
            '2030-03-31T02:00:00.000Z',
        ]);
    });

    it('handles a DST fall-back day: the window lasts the real time between its local ends (2030-10-27)', () => {
        const [day] = generateSlots({
            ...base,
            timezone: 'Europe/Berlin',
            fromDate: '2030-10-27', // Sunday, 03:00 CEST → 02:00 CET
            workingHours: [{ weekday: Weekday.SUNDAY, startMinute: 60, endMinute: 5 * 60 }], // 01:00–05:00 local = 5 real hours
            stepMin: 60,
            durationMin: 60,
        });
        expect(day.slots.map((s) => s.startAt)).toEqual([
            '2030-10-26T23:00:00.000Z',
            '2030-10-27T00:00:00.000Z',
            '2030-10-27T01:00:00.000Z',
            '2030-10-27T02:00:00.000Z',
            '2030-10-27T03:00:00.000Z',
        ]);
        // 02:00 happens twice that night; each slot is a distinct instant
        expect(day.slots.map((s) => s.start)).toEqual(['01:00', '02:00', '02:00', '03:00', '04:00']);
    });

    it('supports windows ending at midnight', () => {
        expect(starts({ workingHours: [{ weekday: Weekday.MONDAY, startMinute: 23 * 60, endMinute: 1440 }] })).toEqual([
            '23:00',
            '23:30',
        ]);
    });
});
