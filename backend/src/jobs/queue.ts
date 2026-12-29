import type { OutgoingEmail } from '../email/mailer';
import type { Prisma, PrismaClient } from '../generated/prisma/client';
import type { BookingEventType } from '../generated/prisma/enums';

/** Every job the system knows, with its payload. */
export interface JobPayloads {
    'email.send': OutgoingEmail;
    /** eventId: the BookingEvent this is about (deduplicates in-app notifications on retries). */
    'booking.notify': { bookingId: string; event: BookingEventType; eventId?: string };
    'payment.refund': { refundId: string };
    /** Files of deleted media rows (storage keys). */
    'media.delete': { keys: string[] };
    /** One push to every device of a user (devices the provider rejects are forgotten). */
    'push.send': { userId: string; title: string; body: string; data: Record<string, string> };
    /**
     * One SMS or WhatsApp message to an E.164 number. A message carrying a secret (a confirmation
     * code) has `sealedBody` instead of `body`: the text encrypted with DATA_ENCRYPTION_KEY.
     */
    'text.send': { channel: 'sms' | 'whatsapp'; to: string } & ({ body: string } | { sealedBody: string });
    /** Time of a provider's schedule became free (ISO instants): tell the waiting list of those days. */
    'waitlist.slot-freed': { providerId: string; from: string; to: string };
}
export type JobName = keyof JobPayloads;

type Db = Prisma.TransactionClient | PrismaClient;

/**
 * Adds a job to the outbox. Pass the transaction client of the state change that causes it:
 * the job then exists if and only if that change commits (transactional outbox, ADR 0003).
 */
export async function enqueue<N extends JobName>(
    db: Db,
    name: N,
    payload: JobPayloads[N],
    opts: { runAt?: Date; maxAttempts?: number } = {},
): Promise<void> {
    await db.job.create({
        data: {
            name,
            payload: payload as unknown as Prisma.InputJsonValue,
            ...(opts.runAt ? { runAt: opts.runAt } : {}),
            ...(opts.maxAttempts ? { maxAttempts: opts.maxAttempts } : {}),
        },
    });
}
