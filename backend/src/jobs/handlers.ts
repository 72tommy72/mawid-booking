import { mediaStorage } from '../media/storage';
import { prisma } from '../core/prisma';
import { decryptSecret } from '../core/crypto';
import { withTransaction } from '../core/tx';
import { sendEmail, type OutgoingEmail } from '../email/mailer';
import { bookingEmail, bookingNotice, type BookingEmailContext, type BookingEmailKind } from '../email/templates';
import type { NewNotification } from '../modules/notifications/notifications.service';
import { dispatch } from '../modules/notifications/delivery';
import { logger } from '../core/logger';
import { pushSender } from '../messaging/push';
import { textSender } from '../messaging/sms';
import { processRefund } from '../modules/payments/payments.service';
import { notifyWaitlist } from '../modules/waitlist/waitlist.service';
import { BookingEventType, BookingStatus } from '../generated/prisma/enums';
import type { JobPayloads } from './queue';
import type { LocaleCode } from '../i18n/locale';
import type { Handlers } from './runner';

export async function loadBookingEmailContext(bookingId: string) {
    const b = await prisma.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: {
            service: { select: { name: true } },
            customer: { select: { id: true, name: true, email: true, locale: true, deletedAt: true } },
            provider: { select: { id: true, name: true, email: true, locale: true, timezone: true, deletedAt: true } },
        },
    });
    const ctx: BookingEmailContext = {
        bookingId: b.id,
        serviceName: b.service.name,
        startAt: b.startAt,
        timezone: b.provider.timezone,
        customerName: b.customer.name,
        providerName: b.provider.name,
        customerDeleted: b.customer.deletedAt !== null,
        providerDeleted: b.provider.deletedAt !== null,
        reason: b.cancelReason,
        notes: b.notes,
    };
    return { booking: b, ctx };
}

/**
 * The event a notification job is about. Messages describe the event as it happened, not the
 * booking's current state (the job may run after later changes: a request confirmed meanwhile
 * must still be announced as a request). Payloads written before `eventId` existed fall back to
 * the latest event of that type.
 */
async function loadEvent(payload: JobPayloads['booking.notify']) {
    return prisma.bookingEvent.findFirst({
        where: payload.eventId ? { id: payload.eventId } : { bookingId: payload.bookingId, type: payload.event },
        orderBy: { createdAt: 'desc' },
        select: { id: true, fromStatus: true, toStatus: true, reason: true, metadata: true, createdAt: true },
    });
}

type EventMetadata = {
    autoConfirmed?: boolean;
    startAt?: string;
    to?: { startAt?: string };
    amount?: number;
    currency?: string;
} | null;

type Recipient = { id: string; email: string; name: string; locale: LocaleCode; deletedAt: Date | null };

/** One message for one recipient; rendered as an email and as an in-app notification. */
export interface BookingMessage {
    kind: BookingEmailKind;
    to: Recipient;
    ctx: BookingEmailContext;
}

/** Who hears about which lifecycle event. Deleted accounts hear nothing (their address is gone). */
export async function bookingMessages(payload: JobPayloads['booking.notify']): Promise<BookingMessage[]> {
    return (await messagesFor(payload)).filter((x) => x.to.deletedAt === null);
}

async function messagesFor(payload: JobPayloads['booking.notify']): Promise<BookingMessage[]> {
    const [{ booking: b, ctx: current }, ev] = await Promise.all([
        loadBookingEmailContext(payload.bookingId),
        loadEvent(payload),
    ]);
    const meta = (ev?.metadata ?? null) as EventMetadata;
    // the time as of the event (a later reschedule doesn't rewrite what was requested)
    const eventStart = meta?.to?.startAt ?? meta?.startAt;
    const ctx = eventStart ? { ...current, startAt: new Date(eventStart) } : current;
    const customer = b.customer;
    const provider = b.provider;
    const m = (kind: BookingEmailKind, to: Recipient, c: BookingEmailContext = ctx): BookingMessage => ({
        kind,
        to,
        ctx: c,
    });
    switch (payload.event) {
        // a prepaid booking is announced when it is paid, like a new booking
        case BookingEventType.PAID:
        case BookingEventType.CREATED: {
            const confirmedAtCreation = meta?.autoConfirmed ?? b.status === BookingStatus.CONFIRMED;
            return confirmedAtCreation
                ? [m('provider.new-booking', provider), m('customer.confirmed', customer)]
                : [m('provider.new-request', provider), m('customer.request-received', customer)];
        }
        case BookingEventType.CONFIRMED:
            return [m('customer.confirmed', customer)];
        case BookingEventType.REJECTED:
            return [m('customer.declined', customer)];
        case BookingEventType.EXPIRED:
            return [
                m(
                    ev?.fromStatus === BookingStatus.AWAITING_PAYMENT ? 'customer.payment-expired' : 'customer.expired',
                    customer,
                ),
            ];
        case BookingEventType.REFUNDED:
            return [
                m('customer.refunded', customer, {
                    ...ctx,
                    refund:
                        meta?.amount !== undefined
                            ? `${meta.amount.toFixed(2)} ${meta.currency ?? ''}`.trim()
                            : undefined,
                    reason: ev?.reason ?? null,
                }),
            ];
        case BookingEventType.COMPLETED:
            return [m('customer.completed', customer)];
        case BookingEventType.RESCHEDULED: {
            const moved = {
                ...ctx,
                reason: ev?.reason ?? null,
                awaitingConfirmation: (ev?.toStatus ?? b.status) === BookingStatus.PENDING,
            };
            return [m('party.rescheduled', customer, moved), m('party.rescheduled', provider, moved)];
        }
        case BookingEventType.CANCELLED:
            if (b.cancelledById === customer.id) return [m('provider.cancelled-by-customer', provider)];
            if (b.cancelledById === provider.id) return [m('customer.cancelled-by-provider', customer)];
            return [m('party.cancelled-by-admin', customer), m('party.cancelled-by-admin', provider)];
        case BookingEventType.NO_SHOW:
            return [];
    }
}

export async function bookingNotificationEmails(payload: JobPayloads['booking.notify']): Promise<OutgoingEmail[]> {
    return (await bookingMessages(payload)).map((x) => bookingEmail(x.kind, x.to, x.ctx));
}

/** `occurredAt`: when the event happened, so the feed is in event order even if jobs ran late. */
export function bookingNotification(message: BookingMessage, sourceKey: string, occurredAt?: Date): NewNotification {
    const { title, body } = bookingNotice(message.kind, message.ctx, message.to.locale);
    return {
        userId: message.to.id,
        type: `booking.${message.kind}`,
        title,
        body,
        data: { bookingId: message.ctx.bookingId },
        sourceKey,
        ...(occurredAt ? { createdAt: occurredAt } : {}),
    };
}

/**
 * Job handlers. Delivery is at-least-once: a handler may run again after a crash, so each one is
 * safe to repeat. booking.notify fans out into one email.send job per recipient (a failure for one
 * recipient retries only that email) and writes the in-app notifications, deduplicated per
 * (user, source event), in the same transaction.
 */
export const handlers: Handlers = {
    'email.send': (email) => sendEmail(email),
    'payment.refund': (payload) => processRefund(payload),
    'media.delete': async ({ keys }) => (await mediaStorage()).delete(keys),
    'waitlist.slot-freed': async (payload) => {
        await notifyWaitlist(payload);
    },
    'booking.notify': async (payload) => {
        const [messages, ev] = await Promise.all([bookingMessages(payload), loadEvent(payload)]);
        const source = `booking-event:${ev?.id ?? `${payload.bookingId}:${payload.event}`}`;
        await withTransaction((tx) =>
            dispatch(
                tx,
                messages.map((x) => ({
                    category: 'BOOKING_UPDATES' as const,
                    notification: bookingNotification(x, source, ev?.createdAt),
                    email: bookingEmail(x.kind, x.to, x.ctx),
                })),
            ),
        );
    },
    'push.send': async ({ userId, title, body, data }) => {
        const devices = await prisma.deviceToken.findMany({ where: { userId }, select: { token: true } });
        if (devices.length === 0) return;
        const { invalidTokens } = await pushSender().send(
            devices.map((d) => d.token),
            { title, body, data },
        );
        if (invalidTokens.length) await prisma.deviceToken.deleteMany({ where: { token: { in: invalidTokens } } });
    },
    'text.send': async (job) => {
        let body: string;
        try {
            body = 'sealedBody' in job ? decryptSecret(job.sealedBody) : job.body;
        } catch {
            // encrypted under another key (rotated): no retry can read it, and a new code can be asked for
            logger.warn({ channel: job.channel }, 'text message could not be decrypted; dropped');
            return;
        }
        try {
            await textSender().send({ channel: job.channel, to: job.to, body });
        } catch (err) {
            // a wrong number or a blocked recipient will not work on a retry
            if (err instanceof Error && err.name === 'PermanentDeliveryError') {
                logger.warn({ channel: job.channel, error: err.message }, 'text message not deliverable');
                return;
            }
            throw err;
        }
    },
};
