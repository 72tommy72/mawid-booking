import { audit } from '../../core/audit';
import { clock } from '../../core/clock';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../../core/errors';
import { reportError } from '../../core/error-reporting';
import { logger } from '../../core/logger';
import { bookingTransitionsTotal } from '../../core/metrics';
import { toAmount } from '../../core/money';
import { prisma } from '../../core/prisma';
import { withTransaction } from '../../core/tx';
import type { Actor, Tx } from '../../core/types';
import {
    BookingEventType,
    BookingStatus,
    PaymentStatus,
    type Payment,
    type Prisma,
    type Refund,
    RefundStatus,
    Role,
} from '../../generated/prisma/client';
import { enqueue } from '../../jobs/queue';
import { config } from '../../config/env';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
    AmbiguousProviderError,
    type CreatePaymentInput,
    paymentGateway,
    toMinorUnits,
    type PaymentGateway,
    type WebhookEventInfo,
} from './gateway';
import { storablePayload } from './webhook-payload';

export function toPaymentDto(p: Payment & { refunds?: Refund[] }) {
    return {
        id: p.id,
        status: p.status,
        provider: p.provider,
        amount: toAmount(p.amount),
        currency: p.currency,
        amountRefunded: toAmount(p.amountRefunded),
        succeededAt: p.succeededAt?.toISOString() ?? null,
        refunds: (p.refunds ?? []).map((r) => ({
            id: r.id,
            amount: toAmount(r.amount),
            status: r.status,
            reason: r.reason,
            createdAt: r.createdAt.toISOString(),
            completedAt: r.completedAt?.toISOString() ?? null,
        })),
    };
}

function requireGateway(): PaymentGateway {
    const g = paymentGateway();
    if (!g) throw new UnprocessableError('Online payments are not enabled', 'PAYMENTS_DISABLED');
    return g;
}

/** Called in the booking's transaction when a prepaid booking is created (its slot is now held). */
export async function createPaymentRecord(
    tx: Tx,
    booking: { id: string; priceAmount: Prisma.Decimal; currency: string },
): Promise<void> {
    await tx.payment.create({
        data: {
            bookingId: booking.id,
            provider: requireGateway().name,
            amount: booking.priceAmount,
            currency: booking.currency,
        },
    });
}

// ---- checkout -------------------------------------------------------------------------------

/**
 * One provider payment per payment row, even under concurrent checkouts: the first caller claims
 * the row with a "pending" marker in providerRef, creates the payment at the provider and stores
 * it; the others wait for it. A claim older than CLAIM_STALE_MS (its caller died) can be taken over.
 * Stripe would deduplicate by itself (idempotency key); Paymob would not.
 */
const PENDING = 'pending:';
const CLAIM_STALE_MS = 60_000;
const isPendingRef = (ref: string) => ref.startsWith(PENDING);
/** Fixed width, so claims compare as strings in time order. */
const pendingMarker = (at: number) => `${PENDING}${String(at).padStart(15, '0')}:${randomUUID()}`;

async function createProviderPayment(paymentId: string, input: CreatePaymentInput) {
    const now = clock.now().getTime();
    const marker = pendingMarker(now);
    const { count } = await prisma.payment.updateMany({
        where: {
            id: paymentId,
            OR: [
                { providerRef: null },
                { providerRef: { startsWith: PENDING, lt: pendingMarker(now - CLAIM_STALE_MS).slice(0, 24) } },
            ],
        },
        data: { providerRef: marker },
    });
    if (count === 1) {
        try {
            const created = await requireGateway().createPayment(input);
            const stored = await prisma.payment.updateMany({
                where: { id: paymentId, providerRef: marker },
                data: {
                    providerRef: created.providerRef,
                    clientSecret: created.clientSecret,
                    checkoutUrl: created.checkoutUrl ?? null,
                },
            });
            if (stored.count === 1) {
                return { clientSecret: created.clientSecret, checkoutUrl: created.checkoutUrl ?? null };
            }
        } catch (err) {
            // give the claim back so the next attempt can try again
            await prisma.payment.updateMany({
                where: { id: paymentId, providerRef: marker },
                data: { providerRef: null },
            });
            throw err;
        }
    }
    // another request is creating it (or just did): wait for its result
    for (let i = 0; i < 20; i++) {
        const row = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
        if (row.providerRef && !isPendingRef(row.providerRef)) {
            return { clientSecret: row.clientSecret, checkoutUrl: row.checkoutUrl };
        }
        await sleep(250);
    }
    throw new ConflictError('The payment is being prepared; try again in a moment', 'CHECKOUT_IN_PROGRESS');
}

/**
 * Starts (or resumes) paying for a held booking and returns what the client needs to complete it
 * with the provider (Stripe.js `confirmPayment` with the client secret). Safe to call repeatedly:
 * the provider call is idempotent on the payment id, so a retry never creates a second charge.
 * The provider is called outside any database transaction.
 */
export async function startCheckout(actor: Actor, bookingId: string) {
    const visible =
        actor.role === Role.ADMIN
            ? { id: bookingId }
            : { id: bookingId, OR: [{ customerId: actor.id }, { providerId: actor.id }] };
    const booking = await prisma.booking.findFirst({
        where: visible,
        include: {
            payment: true,
            service: { select: { name: true } },
            customer: { select: { name: true, email: true, phone: true } },
        },
    });
    if (!booking) throw new NotFoundError('Booking');
    if (booking.customerId !== actor.id) {
        throw new ForbiddenError('Only the customer pays for a booking', 'NOT_THE_CUSTOMER');
    }
    const payment = booking.payment;
    if (!payment) throw new ConflictError('This booking does not require payment', 'PAYMENT_NOT_REQUIRED');
    if (payment.status === PaymentStatus.SUCCEEDED || payment.status === PaymentStatus.REFUNDED) {
        throw new ConflictError('This booking is already paid', 'ALREADY_PAID');
    }
    if (booking.status !== BookingStatus.AWAITING_PAYMENT || !booking.holdExpiresAt) {
        throw new ConflictError('This booking is no longer waiting for payment', 'PAYMENT_NOT_EXPECTED');
    }
    if (booking.holdExpiresAt <= clock.now()) {
        throw new UnprocessableError('The time to pay for this booking has run out', 'PAYMENT_HOLD_EXPIRED');
    }

    let { clientSecret, checkoutUrl } = payment;
    if (!payment.providerRef || isPendingRef(payment.providerRef)) {
        ({ clientSecret, checkoutUrl } = await createProviderPayment(payment.id, {
            idempotencyKey: payment.id,
            amount: toAmount(payment.amount),
            currency: payment.currency,
            description: `${booking.service.name} — booking ${booking.id}`,
            metadata: { bookingId: booking.id, paymentId: payment.id },
            customer: booking.customer,
            returnUrl: `${config.appUrl}/bookings/${booking.id}?payment=done`,
        }));
    }
    return {
        paymentId: payment.id,
        provider: payment.provider,
        status: payment.status,
        amount: toAmount(payment.amount),
        currency: payment.currency,
        clientSecret,
        checkoutUrl,
        holdExpiresAt: booking.holdExpiresAt.toISOString(),
    };
}

// ---- webhooks -------------------------------------------------------------------------------

/**
 * Verifies, deduplicates and applies one webhook delivery, all in one transaction: the event row
 * (unique per provider event id) and its effects commit together, so a replay — or a concurrent
 * duplicate delivery, which waits on the unique index — is recognized and changes nothing.
 * A failure rolls everything back and answers 5xx, so the provider retries later.
 */
export async function handleWebhook(
    provider: string,
    rawBody: Buffer,
    headers: Record<string, string | undefined>,
    query: Record<string, string | undefined> = {},
) {
    const gateway = paymentGateway();
    if (!gateway || gateway.name !== provider) throw new NotFoundError('Webhook endpoint');
    const info = gateway.parseWebhook(rawBody, headers, query);

    return withTransaction(async (tx) => {
        const { count } = await tx.webhookEvent.createMany({
            data: [
                {
                    provider,
                    eventId: info.id,
                    type: info.type === 'ignored' ? info.providerType : info.type,
                    payload: storablePayload(rawBody),
                },
            ],
            skipDuplicates: true,
        });
        if (count === 0) return { received: true, duplicate: true };
        await applyEvent(tx, info);
        await tx.webhookEvent.update({
            where: { provider_eventId: { provider, eventId: info.id } },
            data: { processedAt: clock.now() },
        });
        return { received: true, duplicate: false };
    });
}

async function lockPaymentByRef(tx: Tx, providerRef: string) {
    const [row] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Payment" WHERE "providerRef" = ${providerRef} FOR UPDATE`;
    if (!row) return null;
    return tx.payment.findUniqueOrThrow({
        where: { id: row.id },
        include: { booking: { include: { service: { select: { autoConfirm: true } } } } },
    });
}

async function applyEvent(tx: Tx, info: WebhookEventInfo) {
    switch (info.type) {
        case 'payment.succeeded':
            return paymentSucceeded(tx, info);
        case 'payment.failed': {
            await tx.payment.updateMany({
                where: { providerRef: info.providerRef, status: PaymentStatus.REQUIRES_PAYMENT },
                data: { lastError: info.error.slice(0, 500) },
            });
            return;
        }
        case 'refund.succeeded': {
            const refund = await tx.refund.findUnique({ where: { providerRef: info.refundRef } });
            if (refund) await markRefundSucceeded(tx, refund.id, info.refundRef);
            return;
        }
        case 'refund.failed': {
            const { count } = await tx.refund.updateMany({
                where: { providerRef: info.refundRef, status: RefundStatus.PENDING },
                data: {
                    status: RefundStatus.FAILED,
                    lastError: info.error?.slice(0, 500) ?? null,
                    completedAt: clock.now(),
                },
            });
            if (count)
                reportError(
                    new Error(`Refund ${info.refundRef} failed`),
                    { refundRef: info.refundRef },
                    'refund failed',
                );
            return;
        }
        case 'ignored':
            return;
    }
}

async function paymentSucceeded(tx: Tx, info: Extract<WebhookEventInfo, { type: 'payment.succeeded' }>) {
    const payment = await lockPaymentByRef(tx, info.providerRef);
    if (!payment) {
        logger.warn({ providerRef: info.providerRef }, 'payment webhook for an unknown payment');
        return;
    }
    if (payment.status === PaymentStatus.SUCCEEDED || payment.status === PaymentStatus.REFUNDED) return;
    const expected = toMinorUnits(toAmount(payment.amount), payment.currency);
    if (info.currency !== payment.currency || toMinorUnits(info.amount, info.currency) !== expected) {
        // never confirm on a wrong amount; a human reconciles it
        await tx.payment.update({ where: { id: payment.id }, data: { lastError: 'Amount or currency mismatch' } });
        reportError(
            new Error('Payment amount mismatch'),
            { paymentId: payment.id, expected: toAmount(payment.amount), got: info.amount, currency: info.currency },
            'payment amount mismatch',
        );
        return;
    }
    const now = clock.now();
    await tx.payment.update({
        where: { id: payment.id },
        data: {
            status: PaymentStatus.SUCCEEDED,
            succeededAt: now,
            lastError: null,
            ...(info.chargeRef ? { chargeRef: info.chargeRef } : {}),
        },
    });

    const booking = payment.booking;
    if (booking.status !== BookingStatus.AWAITING_PAYMENT) {
        // paid after the hold expired or the booking was cancelled: give the money back
        await createRefund(tx, payment.id, toAmount(payment.amount), 'Paid after the booking was released');
        return;
    }
    const to = booking.service.autoConfirm ? BookingStatus.CONFIRMED : BookingStatus.PENDING;
    const { count } = await tx.booking.updateMany({
        where: { id: booking.id, status: BookingStatus.AWAITING_PAYMENT },
        data: { status: to, ...(to === BookingStatus.CONFIRMED ? { confirmedAt: now } : {}) },
    });
    if (count !== 1) throw new Error('Booking changed while applying its payment'); // rolled back; retried
    const event = await tx.bookingEvent.create({
        data: {
            bookingId: booking.id,
            type: BookingEventType.PAID,
            fromStatus: BookingStatus.AWAITING_PAYMENT,
            toStatus: to,
            metadata: {
                paymentId: payment.id,
                amount: toAmount(payment.amount),
                currency: payment.currency,
                autoConfirmed: to === BookingStatus.CONFIRMED,
                startAt: booking.startAt.toISOString(),
            },
        },
    });
    await enqueue(tx, 'booking.notify', { bookingId: booking.id, event: BookingEventType.PAID, eventId: event.id });
    bookingTransitionsTotal.inc({ command: 'pay', actor: 'system' });
}

// ---- refunds --------------------------------------------------------------------------------

async function createRefund(tx: Tx, paymentId: string, amount: number, reason: string, requestedById?: string) {
    const refund = await tx.refund.create({
        data: { paymentId, amount, reason: reason.slice(0, 200), requestedById: requestedById ?? null },
    });
    await enqueue(tx, 'payment.refund', { refundId: refund.id }, { maxAttempts: 8 });
    return refund;
}

/** Paid amount minus refunds that succeeded or are under way. */
function refundable(payment: Payment & { refunds: Refund[] }): number {
    const committed = payment.refunds
        .filter((r) => r.status !== RefundStatus.FAILED)
        .reduce((sum, r) => sum + toAmount(r.amount), 0);
    return Math.round((toAmount(payment.amount) - committed) * 100) / 100;
}

/**
 * A partial (or full) refund of a paid booking, without cancelling it: a goodwill gesture, a
 * shorter visit, a price adjustment. The booking's provider or an admin decides; the customer is
 * notified when the money is back. Admin refunds are audited.
 */
export async function requestRefund(actor: Actor, bookingId: string, input: { amount: number; reason: string }) {
    const visible =
        actor.role === Role.ADMIN
            ? { id: bookingId }
            : { id: bookingId, OR: [{ customerId: actor.id }, { providerId: actor.id }] };
    const booking = await prisma.booking.findFirst({ where: visible, select: { id: true, providerId: true } });
    if (!booking) throw new NotFoundError('Booking');
    const isAdmin = actor.role === Role.ADMIN && booking.providerId !== actor.id;
    if (booking.providerId !== actor.id && !isAdmin) {
        throw new ForbiddenError('Only the provider or an administrator can refund', 'REFUND_NOT_ALLOWED');
    }
    return withTransaction(async (tx) => {
        const [locked] = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM "Payment" WHERE "bookingId" = ${bookingId} FOR UPDATE`;
        if (!locked) throw new ConflictError('This booking was not paid online', 'NOT_PAID');
        const payment = await tx.payment.findUniqueOrThrow({ where: { id: locked.id }, include: { refunds: true } });
        if (payment.status !== PaymentStatus.SUCCEEDED) {
            throw new ConflictError('There is no payment to refund on this booking', 'NOT_PAID');
        }
        const remaining = refundable(payment);
        if (input.amount > remaining) {
            throw new UnprocessableError(
                `At most ${remaining.toFixed(2)} ${payment.currency} can be refunded`,
                'REFUND_TOO_LARGE',
                { remaining },
            );
        }
        const refund = await createRefund(tx, payment.id, input.amount, input.reason, actor.id);
        if (isAdmin) {
            await audit(tx, {
                actorId: actor.id,
                action: 'payment.refunded_by_admin',
                targetType: 'Booking',
                targetId: bookingId,
                details: {
                    refundId: refund.id,
                    amount: input.amount,
                    currency: payment.currency,
                    reason: input.reason,
                },
            });
        }
        const updated = await tx.payment.findUniqueOrThrow({
            where: { id: payment.id },
            include: { refunds: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
        });
        return toPaymentDto(updated);
    });
}

/**
 * In the transaction that cancels or rejects a booking: a paid booking is refunded in full
 * (minus anything already refunded or being refunded). The provider is called by the worker.
 */
export async function refundIfPaid(tx: Tx, bookingId: string, reason: string): Promise<boolean> {
    // locked like requestRefund, so a cancellation and a partial refund can't both count the same money
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Payment" WHERE "bookingId" = ${bookingId} FOR UPDATE`;
    if (!locked) return false;
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: locked.id }, include: { refunds: true } });
    if (payment.status !== PaymentStatus.SUCCEEDED) return false;
    const remaining = refundable(payment);
    if (remaining <= 0) return false;
    await createRefund(tx, payment.id, remaining, reason);
    return true;
}

/** An unpaid payment stops being payable when its booking is cancelled or its hold expires. */
export async function cancelUnpaid(tx: Tx, bookingId: string): Promise<void> {
    await tx.payment.updateMany({
        where: { bookingId, status: PaymentStatus.REQUIRES_PAYMENT },
        data: { status: PaymentStatus.CANCELED },
    });
}

async function markRefundSucceeded(tx: Tx, refundId: string, refundRef: string) {
    const now = clock.now();
    const { count } = await tx.refund.updateMany({
        where: { id: refundId, status: { in: [RefundStatus.PENDING, RefundStatus.UNKNOWN] } },
        data: { status: RefundStatus.SUCCEEDED, providerRef: refundRef, completedAt: now },
    });
    if (count !== 1) return; // already applied (webhook and job both report it)
    const refund = await tx.refund.findUniqueOrThrow({ where: { id: refundId }, include: { payment: true } });
    const payment = refund.payment;
    const refunded = Math.round((toAmount(payment.amountRefunded) + toAmount(refund.amount)) * 100) / 100;
    await tx.payment.update({
        where: { id: payment.id },
        data: {
            amountRefunded: refunded,
            ...(refunded >= toAmount(payment.amount) ? { status: PaymentStatus.REFUNDED } : {}),
        },
    });
    const event = await tx.bookingEvent.create({
        data: {
            bookingId: payment.bookingId,
            type: BookingEventType.REFUNDED,
            reason: refund.reason,
            metadata: { refundId, amount: toAmount(refund.amount), currency: payment.currency },
        },
    });
    await enqueue(tx, 'booking.notify', {
        bookingId: payment.bookingId,
        event: BookingEventType.REFUNDED,
        eventId: event.id,
    });
}

/**
 * Job payment.refund: sends one refund to the provider (idempotent on the refund id, so a retried
 * job never refunds twice). Provider errors throw, and the job is retried with backoff.
 */
export async function processRefund({ refundId }: { refundId: string }): Promise<void> {
    const refund = await prisma.refund.findUnique({ where: { id: refundId }, include: { payment: true } });
    if (!refund || refund.status !== RefundStatus.PENDING) return;
    const { payment } = refund;
    if (!payment.providerRef) throw new Error(`Payment ${payment.id} has no provider reference`);
    let result: Awaited<ReturnType<PaymentGateway['refund']>>;
    try {
        result = await requireGateway().refund({
            idempotencyKey: refund.id,
            providerRef: payment.providerRef,
            chargeRef: payment.chargeRef,
            amount: toAmount(refund.amount),
            currency: payment.currency,
        });
    } catch (err) {
        if (!(err instanceof AmbiguousProviderError)) throw err; // retried with backoff
        // the provider may have refunded: never send it twice, and keep counting it as refunded
        // until a person checks the dashboard and settles it (POST /admin/refunds/:id/resolve)
        await prisma.refund.updateMany({
            where: { id: refund.id, status: RefundStatus.PENDING },
            data: {
                status: RefundStatus.UNKNOWN,
                lastError: `Outcome unknown, check the provider dashboard: ${err.message}`.slice(0, 500),
            },
        });
        reportError(err, { refundId: refund.id, paymentId: payment.id }, 'refund outcome unknown');
        return;
    }
    await withTransaction(async (tx) => {
        if (result.status === 'succeeded') return markRefundSucceeded(tx, refund.id, result.refundRef);
        if (result.status === 'failed') {
            await tx.refund.updateMany({
                where: { id: refund.id, status: RefundStatus.PENDING },
                data: { status: RefundStatus.FAILED, providerRef: result.refundRef, completedAt: clock.now() },
            });
            reportError(
                new Error(`Refund ${refund.id} failed at the provider`),
                { refundId: refund.id },
                'refund failed',
            );
            return;
        }
        // pending at the provider: the refund webhook completes it
        await tx.refund.update({ where: { id: refund.id }, data: { providerRef: result.refundRef } });
    });
}

// ---- refunds that need a person ---------------------------------------------------------------

export async function listRefundsToSettle() {
    const rows = await prisma.refund.findMany({
        where: { status: RefundStatus.UNKNOWN },
        include: { payment: { select: { bookingId: true, provider: true, currency: true, chargeRef: true } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 200,
    });
    return rows.map((r) => ({
        id: r.id,
        bookingId: r.payment.bookingId,
        provider: r.payment.provider,
        chargeRef: r.payment.chargeRef,
        amount: toAmount(r.amount),
        currency: r.payment.currency,
        reason: r.reason,
        lastError: r.lastError,
        createdAt: r.createdAt.toISOString(),
    }));
}

/**
 * An administrator settles a refund whose outcome was unknown, after checking the provider's
 * dashboard: it happened (the payment and the customer are updated as for any refund) or it did
 * not (the amount can be refunded again). Audited.
 */
export async function settleRefund(
    admin: Actor,
    id: string,
    input: { outcome: 'succeeded' | 'failed'; providerRef?: string; note: string },
) {
    return withTransaction(async (tx) => {
        const [row] = await tx.$queryRaw<{ id: string; status: string; paymentId: string }[]>`
            SELECT id, status::text, "paymentId" FROM "Refund" WHERE id = ${id} FOR UPDATE`;
        if (!row) throw new NotFoundError('Refund');
        if (row.status !== RefundStatus.UNKNOWN) {
            throw new ConflictError('Only refunds with an unknown outcome are settled by hand', 'REFUND_NOT_UNKNOWN');
        }
        if (input.outcome === 'succeeded') {
            await markRefundSucceeded(tx, id, input.providerRef ?? `manual_${id}`);
        } else {
            await tx.refund.update({
                where: { id },
                data: { status: RefundStatus.FAILED, completedAt: clock.now(), lastError: input.note.slice(0, 500) },
            });
        }
        const payment = await tx.payment.findUniqueOrThrow({ where: { id: row.paymentId } });
        await audit(tx, {
            actorId: admin.id,
            action: 'refund.settled',
            targetType: 'Booking',
            targetId: payment.bookingId,
            details: { refundId: id, outcome: input.outcome, note: input.note },
        });
        return { id, status: input.outcome === 'succeeded' ? RefundStatus.SUCCEEDED : RefundStatus.FAILED };
    });
}
