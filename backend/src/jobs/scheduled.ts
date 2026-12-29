import { config } from '../config/env';
import { clock } from '../core/clock';
import { reportError } from '../core/error-reporting';
import { logger } from '../core/logger';
import { prisma } from '../core/prisma';
import { withTransaction } from '../core/tx';
import { bookingEmail } from '../email/templates';
import { BookingStatus } from '../generated/prisma/enums';
import { runCommand } from '../modules/bookings/bookings.service';
import { bookingNotification, loadBookingEmailContext } from './handlers';
import { dispatch } from '../modules/notifications/delivery';

const BATCH = 500;

/**
 * Reminder for confirmed bookings starting within REMINDER_LEAD_HOURS. The conditional update on
 * reminderSentAt is the claim: with several workers (or a retry) each booking is reminded once.
 */
export async function sendReminders(now = clock.now()): Promise<number> {
    const until = new Date(now.getTime() + config.jobs.reminderLeadHours * 3_600_000);
    const due = await prisma.booking.findMany({
        where: { status: BookingStatus.CONFIRMED, reminderSentAt: null, startAt: { gt: now, lte: until } },
        select: { id: true },
        orderBy: { startAt: 'asc' },
        take: BATCH,
    });
    let sent = 0;
    for (const { id } of due) {
        const { booking, ctx } = await loadBookingEmailContext(id);
        await withTransaction(async (tx) => {
            const { count } = await tx.booking.updateMany({
                where: { id, status: BookingStatus.CONFIRMED, reminderSentAt: null },
                data: { reminderSentAt: now },
            });
            if (count !== 1) return; // claimed by another worker, or no longer confirmed
            // keyed by the start time: a rescheduled booking gets its own reminder
            await dispatch(tx, [
                {
                    category: 'REMINDERS',
                    notification: bookingNotification(
                        { kind: 'customer.reminder', to: booking.customer, ctx },
                        `booking-reminder:${id}:${booking.startAt.toISOString()}`,
                    ),
                    email: bookingEmail('customer.reminder', booking.customer, ctx),
                },
            ]);
            sent++;
        });
    }
    return sent;
}

/** Runs a system command on each booking; one failure (e.g. a concurrent change) doesn't stop the batch. */
async function transitionAll(ids: { id: string }[], command: 'complete' | 'expire', reason: string): Promise<number> {
    let done = 0;
    for (const { id } of ids) {
        try {
            await runCommand(null, id, command, reason);
            done++;
        } catch (err) {
            logger.warn({ bookingId: id, command, error: (err as Error).message }, 'scheduled transition skipped');
        }
    }
    return done;
}

/** CONFIRMED bookings whose end has passed become COMPLETED (providers can also do it earlier). */
export async function completeFinishedBookings(now = clock.now()): Promise<number> {
    const ids = await prisma.booking.findMany({
        where: { status: BookingStatus.CONFIRMED, endAt: { lte: now } },
        select: { id: true },
        take: BATCH,
    });
    return transitionAll(ids, 'complete', 'completed automatically after the appointment');
}

/** PENDING bookings the provider never confirmed expire once their start time has passed. */
export async function expireStalePending(now = clock.now()): Promise<number> {
    const [unconfirmed, unpaid] = await Promise.all([
        prisma.booking.findMany({
            where: { status: BookingStatus.PENDING, startAt: { lte: now } },
            select: { id: true },
            take: BATCH,
        }),
        // prepaid bookings whose payment hold ran out release their slot
        prisma.booking.findMany({
            where: { status: BookingStatus.AWAITING_PAYMENT, holdExpiresAt: { lte: now } },
            select: { id: true },
            take: BATCH,
        }),
    ]);
    return (
        (await transitionAll(unconfirmed, 'expire', 'not confirmed before the start time')) +
        (await transitionAll(unpaid, 'expire', 'payment not received in time'))
    );
}

const DAY = 86_400_000;

/**
 * Table hygiene. Keeps a week of history for debugging (and FAILED jobs for 30 days so they can
 * be inspected and replayed, notifications for 180 days); everything older that can no longer be
 * used is deleted.
 */
export async function cleanup(now = clock.now()): Promise<number> {
    const weekAgo = new Date(now.getTime() - 7 * DAY);
    const monthAgo = new Date(now.getTime() - 30 * DAY);
    const halfYearAgo = new Date(now.getTime() - 180 * DAY);
    const dayAgo = new Date(now.getTime() - DAY);
    const quarterAgo = new Date(now.getTime() - 90 * DAY);
    const [refresh, oneTime, done, failed, notifications, idempotency, webhooks] = await Promise.all([
        prisma.refreshToken.deleteMany({
            where: { OR: [{ expiresAt: { lt: weekAgo } }, { revokedAt: { lt: weekAgo } }] },
        }),
        prisma.oneTimeToken.deleteMany({
            where: { OR: [{ expiresAt: { lt: weekAgo } }, { usedAt: { lt: weekAgo } }] },
        }),
        prisma.job.deleteMany({ where: { status: 'DONE', completedAt: { lt: weekAgo } } }),
        prisma.job.deleteMany({ where: { status: 'FAILED', createdAt: { lt: monthAgo } } }),
        // the bell shows recent activity; the booking history (BookingEvent) is kept forever
        prisma.notification.deleteMany({ where: { createdAt: { lt: halfYearAgo } } }),
        // clients retry within minutes; a day covers any sane retry policy
        prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: dayAgo } } }),
        // providers stop redelivering after a few days; the payment rows keep the outcome
        prisma.webhookEvent.deleteMany({ where: { receivedAt: { lt: quarterAgo } } }),
    ]);
    return (
        refresh.count +
        oneTime.count +
        done.count +
        failed.count +
        notifications.count +
        idempotency.count +
        webhooks.count
    );
}

interface Schedule {
    name: string;
    everyMs: number;
    run: () => Promise<number>;
}

export const SCHEDULES: Schedule[] = [
    { name: 'bookings.remind', everyMs: 5 * 60_000, run: () => sendReminders() },
    // every minute: payment holds are short (PAYMENT_HOLD_MINUTES)
    { name: 'bookings.expire-pending', everyMs: 60_000, run: () => expireStalePending() },
    { name: 'bookings.complete', everyMs: 15 * 60_000, run: () => completeFinishedBookings() },
    { name: 'maintenance.cleanup', everyMs: 6 * 3_600_000, run: () => cleanup() },
];

/**
 * Starts the periodic tasks in this process. Each task is an idempotent claim, so running several
 * workers is safe; a task never overlaps itself within one process. Returns a stop function.
 */
export function startSchedules(schedules: Schedule[] = SCHEDULES): () => void {
    const running = new Set<string>();
    const tick = async (s: Schedule) => {
        if (running.has(s.name)) return;
        running.add(s.name);
        try {
            const n = await s.run();
            if (n > 0) logger.info({ task: s.name, processed: n }, 'scheduled task ran');
        } catch (err) {
            reportError(err, { task: s.name }, 'scheduled task failed');
        } finally {
            running.delete(s.name);
        }
    };
    const timers = schedules.flatMap((s) => [
        setTimeout(() => void tick(s), 5_000),
        setInterval(() => void tick(s), s.everyMs),
    ]);
    return () => timers.forEach((t) => clearTimeout(t));
}
