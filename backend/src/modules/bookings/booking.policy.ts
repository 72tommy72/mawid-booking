import { BookingStatus } from '../../generated/prisma/enums';

/**
 * Cancellation policy (audit M.3, option A — chosen):
 * - customers: a PENDING booking until it starts; a CONFIRMED booking until
 *   `cancellationCutoffHours` before it starts (configured per service)
 * - providers: until the start, with a reason
 * - admins: any time, with a reason
 */
export function customerCancellationDeadline(b: {
    status: BookingStatus;
    startAt: Date;
    cancellationCutoffHours: number;
}): Date {
    if (b.status !== BookingStatus.CONFIRMED) return b.startAt;
    return new Date(b.startAt.getTime() - b.cancellationCutoffHours * 3_600_000);
}
