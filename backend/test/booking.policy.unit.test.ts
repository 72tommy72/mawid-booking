/** P3-4 — cancellation policy as a pure function (slot generation is covered in slots.unit.test.ts). */
import { BookingStatus } from '../src/generated/prisma/client';
import { customerCancellationDeadline } from '../src/modules/bookings/booking.policy';

const startAt = new Date('2030-01-07T08:00:00Z');

describe('customerCancellationDeadline (P3-4)', () => {
    it('pending bookings: until the start, whatever the cutoff', () => {
        expect(
            customerCancellationDeadline({ status: BookingStatus.PENDING, startAt, cancellationCutoffHours: 48 }),
        ).toEqual(startAt);
    });

    it.each([
        [0, '2030-01-07T08:00:00.000Z'],
        [2, '2030-01-07T06:00:00.000Z'],
        [24, '2030-01-06T08:00:00.000Z'],
        [72, '2030-01-04T08:00:00.000Z'],
    ])('confirmed bookings with a %i h cutoff: until %s', (cutoff, expected) => {
        expect(
            customerCancellationDeadline({
                status: BookingStatus.CONFIRMED,
                startAt,
                cancellationCutoffHours: cutoff,
            }).toISOString(),
        ).toBe(expected);
    });
});
