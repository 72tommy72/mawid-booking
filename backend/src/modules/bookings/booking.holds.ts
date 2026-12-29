import { BookingStatus, type Prisma } from '../../generated/prisma/client';
import { ACTIVE_BOOKING_STATUSES } from './booking.state';

/**
 * Bookings that hold time on the schedule right now: PENDING, CONFIRMED, and AWAITING_PAYMENT
 * holds that have not run out. An overdue hold is already free for availability and conflict
 * checks, even before the expiry task (or a booking that needs the slot) marks it EXPIRED.
 */
export function holdingTime(now: Date): Prisma.BookingWhereInput {
    return {
        status: { in: ACTIVE_BOOKING_STATUSES },
        NOT: { status: BookingStatus.AWAITING_PAYMENT, holdExpiresAt: { lte: now } },
    };
}
