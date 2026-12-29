import express, { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config/env';
import { createRouter } from '../../core/http';
import { ErrorResponseSchema, registry } from '../../core/openapi';
import { prisma } from '../../core/prisma';
import { idParams } from '../../core/schemas';
import { NotFoundError } from '../../core/errors';
import { FakeGateway, paymentGateway } from './gateway';
import * as payments from './payments.service';

const CheckoutSchema = z
    .object({
        paymentId: z.uuid(),
        provider: z.enum(['fake', 'stripe', 'paymob']),
        status: z.enum(['REQUIRES_PAYMENT', 'SUCCEEDED', 'CANCELED', 'REFUNDED']),
        amount: z.number(),
        currency: z.string(),
        clientSecret: z
            .string()
            .nullable()
            .meta({ description: 'Stripe: pass to stripe.confirmPayment() in the browser' }),
        checkoutUrl: z
            .string()
            .nullable()
            .meta({ description: 'Paymob: send the customer to this hosted payment page (card or mobile wallet)' }),
        holdExpiresAt: z.iso.datetime(),
    })
    .meta({ id: 'Checkout' });

/** Authenticated payment actions, part of the regular JSON API. */
const r = createRouter('/api/v1/bookings', ['Payments']);

r.post('/:id/payment', {
    summary: 'Start (or resume) paying for a held booking',
    description:
        'Customers of AWAITING_PAYMENT bookings, before `holdExpiresAt`. Returns what the client needs to complete ' +
        'the payment with the provider. Safe to call again (same payment, never a second charge). The booking becomes ' +
        'PENDING or CONFIRMED when the provider reports success (webhook).',
    auth: 'required',
    request: { params: idParams },
    response: CheckoutSchema,
    errors: [403, 409, 422],
    idempotent: true,
    handler: ({ user, params }) => payments.startCheckout(user, params.id),
});

const RefundBody = z.object({
    amount: z.number().positive().max(1_000_000).multipleOf(0.01).meta({ example: 50 }),
    reason: z.string().trim().min(3).max(200).meta({ description: 'Shown to the customer' }),
});

const PaymentSchema = z
    .object({
        id: z.uuid(),
        status: z.enum(['REQUIRES_PAYMENT', 'SUCCEEDED', 'CANCELED', 'REFUNDED']),
        provider: z.string(),
        amount: z.number(),
        currency: z.string(),
        amountRefunded: z.number(),
        succeededAt: z.iso.datetime().nullable(),
        refunds: z.array(
            z.object({
                id: z.uuid(),
                amount: z.number(),
                status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'UNKNOWN']),
                reason: z.string(),
                createdAt: z.iso.datetime(),
                completedAt: z.iso.datetime().nullable(),
            }),
        ),
    })
    .meta({ id: 'Payment' });

r.post('/:id/refunds', {
    summary: 'Refund part (or all) of a paid booking without cancelling it',
    description:
        'The booking’s provider or an administrator (audited). At most what was paid minus earlier refunds ' +
        '(422 REFUND_TOO_LARGE with `details.remaining`); 409 NOT_PAID without a successful online payment. ' +
        'The refund is sent to the payment provider in the background; the customer is notified when it succeeds. ' +
        'Cancelling a paid booking still refunds the rest automatically.',
    auth: 'required',
    request: { params: idParams, body: RefundBody },
    status: 201,
    response: PaymentSchema,
    errors: [403, 409, 422],
    idempotent: true,
    handler: ({ user, params, body }) => payments.requestRefund(user, params.id, body),
});

export const paymentActionsRouter = r.router;

/**
 * Provider webhooks: mounted before the JSON body parser, because the signature is computed over
 * the exact raw bytes. Answers 2xx once the event is stored and applied (or recognized as a
 * duplicate); 400 on a bad signature; 5xx makes the provider retry.
 */
export const webhookRouter = Router();
webhookRouter.post(
    '/api/v1/payments/webhooks/:provider',
    express.raw({ type: '*/*', limit: '1mb' }),
    async (req, res) => {
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
        const headers = Object.fromEntries(
            Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v]),
        );
        const query = Object.fromEntries(
            Object.entries(req.query).map(([k, v]) => [k, typeof v === 'string' ? v : undefined]),
        );
        const result = await payments.handleWebhook(String(req.params.provider), body, headers, query);
        res.status(200).json({ data: result });
    },
);

registry.registerPath({
    method: 'post',
    path: '/api/v1/payments/webhooks/{provider}',
    tags: ['Payments'],
    summary: 'Payment provider webhook (called by Stripe or Paymob, not by clients)',
    description:
        'Stripe: signature over the raw body (`Stripe-Signature`). Paymob: the transaction processed callback, ' +
        'HMAC-SHA512 in the `hmac` query parameter. Each provider event is applied once; replays answer ' +
        '`{ duplicate: true }`.',
    request: { params: z.object({ provider: z.enum(['stripe', 'paymob', 'fake']) }) },
    responses: {
        200: {
            description: 'Stored and applied, or a duplicate',
            content: {
                'application/json': {
                    schema: z.object({ data: z.object({ received: z.boolean(), duplicate: z.boolean() }) }),
                },
            },
        },
        400: { description: 'Bad signature', content: { 'application/json': { schema: ErrorResponseSchema } } },
        404: { description: 'Unknown provider', content: { 'application/json': { schema: ErrorResponseSchema } } },
    },
});

/**
 * Development only (PAYMENTS_PROVIDER=fake, never in production): completes a payment the way the
 * provider would — a signed webhook through the same code path — so the web client can be built
 * and demoed without a Stripe account.
 */
const dev = createRouter('/api/v1/payments/fake', ['Payments']);
dev.post('/:id/succeed', {
    summary: 'Development: simulate a successful payment (fake provider only)',
    auth: 'required',
    request: { params: idParams },
    response: z.object({ received: z.boolean(), duplicate: z.boolean() }),
    handler: async ({ user, params }) => {
        const gateway = paymentGateway();
        const payment = await prisma.payment.findFirst({
            where: { id: params.id, booking: { customerId: user.id } },
        });
        if (!(gateway instanceof FakeGateway) || config.isProduction || !payment?.providerRef) {
            throw new NotFoundError('Payment');
        }
        const body = JSON.stringify({
            id: `evt_fake_${payment.id}`,
            type: 'payment.succeeded',
            providerRef: payment.providerRef,
            amount: Number(payment.amount),
            currency: payment.currency,
        });
        return payments.handleWebhook('fake', Buffer.from(body), { 'x-fake-signature': gateway.sign(body) });
    },
});
export const fakePaymentsRouter = dev.router;
