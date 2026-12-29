import request from 'supertest';
import Stripe from 'stripe';
import app from '../src/app';
import { config } from '../src/config/env';
import { prisma } from '../src/core/prisma';
import { expireStalePending } from '../src/jobs/scheduled';
import {
    FakeGateway,
    paymentGateway,
    setPaymentGateway,
    StripeGateway,
    toMinorUnits,
    type PaymentGateway,
} from '../src/modules/payments/gateway';
import { truncateAll } from './helpers/db';
import { clearEmails, sentEmails } from './helpers/email';
import { bearer, makeCustomer, makeService } from './helpers/factories';
import { drainJobs } from './helpers/jobs';
import { bookingScenario, freezeClock, mondayCairo, NOW, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    clearEmails();
    freezeClock();
});
afterEach(() => setPaymentGateway(undefined));
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

const api = () => request(app);
const MINUTE = 60_000;
type User = { id: string; role: 'CUSTOMER' | 'PROVIDER' | 'ADMIN' };

const fake = () => paymentGateway() as FakeGateway;

function webhook(event: object, sign: (body: string) => string = (b) => fake().sign(b)) {
    const body = JSON.stringify(event);
    return api()
        .post('/api/v1/payments/webhooks/fake')
        .set('Content-Type', 'application/json')
        .set('X-Fake-Signature', sign(body))
        .send(body);
}

async function prepaid(serviceOverrides: Record<string, unknown> = {}) {
    const world = await bookingScenario({ requiresPrepayment: true, ...serviceOverrides });
    const res = await api()
        .post('/api/v1/bookings')
        .set(...bearer(world.customer))
        .send({ serviceId: world.service.id, startAt: mondayCairo('10:00') });
    expect(res.status).toBe(201);
    return { ...world, booking: res.body.data as { id: string; payment: { id: string } } };
}

async function checkout(customer: User, bookingId: string) {
    return api()
        .post(`/api/v1/bookings/${bookingId}/payment`)
        .set(...bearer(customer));
}

/** The provider reports success for this booking's payment. */
async function paid(customer: User, bookingId: string, overrides: Record<string, unknown> = {}) {
    const started = await checkout(customer, bookingId);
    expect(started.status).toBe(200);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { bookingId } });
    return webhook({
        id: `evt_${payment.id}`,
        type: 'payment.succeeded',
        providerRef: payment.providerRef,
        amount: Number(payment.amount),
        currency: payment.currency,
        ...overrides,
    });
}

describe('prepaid bookings (P10-7)', () => {
    it('hold the slot while the customer pays, and tell nobody yet', async () => {
        const { booking, customer, service } = await prepaid();
        expect(booking).toMatchObject({
            status: 'AWAITING_PAYMENT',
            holdExpiresAt: new Date(NOW.getTime() + config.payments.holdMinutes * MINUTE).toISOString(),
            payment: { status: 'REQUIRES_PAYMENT', provider: 'fake', amount: 400, currency: 'EGP', amountRefunded: 0 },
            allowedActions: ['cancel', 'pay'],
        });
        expect(await prisma.job.count({ where: { name: 'booking.notify' } })).toBe(0);

        const other = await makeCustomer();
        const taken = await api()
            .post('/api/v1/bookings')
            .set(...bearer(other))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        expect(taken.status).toBe(409);
        expect(taken.body.error.code).toBe('SLOT_TAKEN');
        expect(customer).toBeDefined();
    });

    it('checkout returns the client secret; calling again reuses the same payment', async () => {
        const { booking, customer, provider } = await prepaid();
        const first = await checkout(customer, booking.id);
        expect(first.body.data).toMatchObject({
            paymentId: booking.payment.id,
            provider: 'fake',
            status: 'REQUIRES_PAYMENT',
            amount: 400,
            currency: 'EGP',
            clientSecret: `fake_pi_${booking.payment.id}_secret`,
        });
        const second = await checkout(customer, booking.id);
        expect(second.body.data.clientSecret).toBe(first.body.data.clientSecret);

        expect((await checkout(provider, booking.id)).body.error.code).toBe('NOT_THE_CUSTOMER');
        expect((await checkout(await makeCustomer(), booking.id)).status).toBe(404);
    });

    it('a successful payment moves the booking on and announces it; replays change nothing', async () => {
        const { booking, customer, provider } = await prepaid();
        const res = await paid(customer, booking.id);
        expect(res.status).toBe(200);
        expect(res.body.data).toEqual({ received: true, duplicate: false });

        const row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id }, include: { payment: true } });
        expect(row.status).toBe('PENDING'); // manual confirmation: now the provider decides
        expect(row.payment).toMatchObject({ status: 'SUCCEEDED' });
        const events = await prisma.bookingEvent.findMany({
            where: { bookingId: booking.id },
            orderBy: { createdAt: 'asc' },
        });
        expect(events.map((e) => e.type)).toEqual(['CREATED', 'PAID']);

        // the provider redelivers the same event
        const payment = await prisma.payment.findUniqueOrThrow({ where: { bookingId: booking.id } });
        const again = await webhook({
            id: `evt_${payment.id}`,
            type: 'payment.succeeded',
            providerRef: payment.providerRef,
            amount: 400,
            currency: 'EGP',
        });
        expect(again.body.data).toEqual({ received: true, duplicate: true });
        expect(await prisma.bookingEvent.count({ where: { bookingId: booking.id, type: 'PAID' } })).toBe(1);

        await drainJobs();
        expect(sentEmails.map((e) => [e.to, e.subject])).toEqual(
            expect.arrayContaining([
                [provider.email, 'New booking request: Consultation'],
                [customer.email, 'Booking request sent: Consultation'],
            ]),
        );
    });

    it('concurrent duplicate deliveries are applied once', async () => {
        const { booking, customer } = await prepaid({ autoConfirm: true });
        await checkout(customer, booking.id);
        const payment = await prisma.payment.findUniqueOrThrow({ where: { bookingId: booking.id } });
        const event = {
            id: 'evt_dup',
            type: 'payment.succeeded',
            providerRef: payment.providerRef,
            amount: 400,
            currency: 'EGP',
        };
        const results = await Promise.all([webhook(event), webhook(event), webhook(event)]);
        expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
        expect(results.filter((r) => r.body.data.duplicate === false)).toHaveLength(1);
        expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('CONFIRMED');
        expect(await prisma.bookingEvent.count({ where: { type: 'PAID' } })).toBe(1);
    });

    it('rejects forged, stale or misrouted webhooks', async () => {
        const { booking, customer } = await prepaid();
        await checkout(customer, booking.id);
        const payment = await prisma.payment.findUniqueOrThrow({ where: { bookingId: booking.id } });
        const event = {
            id: 'evt_x',
            type: 'payment.succeeded',
            providerRef: payment.providerRef,
            amount: 400,
            currency: 'EGP',
        };

        const forged = await webhook(event, () => 't=1,v1=deadbeef');
        expect(forged.status).toBe(400);
        expect(forged.body.error.code).toBe('INVALID_SIGNATURE');

        const wrongKey = new FakeGateway('another-secret-another-secret-00');
        expect((await webhook(event, (b) => wrongKey.sign(b))).status).toBe(400);

        const stale = await webhook(event, (b) => fake().sign(b, Math.floor(Date.now() / 1000) - 3600));
        expect(stale.status).toBe(400);

        const tampered = JSON.stringify({ ...event, amount: 1 });
        const sig = fake().sign(JSON.stringify(event));
        const res = await api()
            .post('/api/v1/payments/webhooks/fake')
            .set('Content-Type', 'application/json')
            .set('X-Fake-Signature', sig)
            .send(tampered);
        expect(res.status).toBe(400);

        expect((await api().post('/api/v1/payments/webhooks/stripe').send('{}')).status).toBe(404);
        expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('AWAITING_PAYMENT');
    });

    it('never confirms on a wrong amount', async () => {
        const { booking, customer } = await prepaid();
        const res = await paid(customer, booking.id, { amount: 1 });
        expect(res.status).toBe(200);
        const row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id }, include: { payment: true } });
        expect(row.status).toBe('AWAITING_PAYMENT');
        expect(row.payment).toMatchObject({ status: 'REQUIRES_PAYMENT', lastError: 'Amount or currency mismatch' });
    });

    it('an unpaid hold runs out: the slot is free again and the customer is told', async () => {
        const { booking, customer, service } = await prepaid();
        freezeClock(new Date(NOW.getTime() + (config.payments.holdMinutes + 1) * MINUTE));

        // availability already shows the slot; a new booking takes it and releases the old hold
        const slots = await api().get(`/api/v1/services/${service.id}/slots?date=2030-01-07`);
        expect(JSON.stringify(slots.body)).toContain(mondayCairo('10:00'));
        const expiredCheckout = await checkout(customer, booking.id);
        expect(expiredCheckout.body.error.code).toBe('PAYMENT_HOLD_EXPIRED');

        const other = await makeCustomer();
        const res = await api()
            .post('/api/v1/bookings')
            .set(...bearer(other))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        expect(res.status).toBe(201);

        const old = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id }, include: { payment: true } });
        expect(old.status).toBe('EXPIRED');
        expect(old.payment?.status).toBe('CANCELED');
        await drainJobs();
        expect(sentEmails.find((e) => e.to === customer.email)?.subject).toBe('Booking released: Consultation');
    });

    it('the expiry task releases overdue holds', async () => {
        const { booking } = await prepaid();
        freezeClock(new Date(NOW.getTime() + (config.payments.holdMinutes + 1) * MINUTE));
        expect(await expireStalePending()).toBe(1);
        expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('EXPIRED');
    });

    it('a payment that arrives after the hold ran out is refunded automatically', async () => {
        const { booking, customer } = await prepaid();
        await checkout(customer, booking.id);
        freezeClock(new Date(NOW.getTime() + (config.payments.holdMinutes + 1) * MINUTE));
        await expireStalePending();

        const payment = await prisma.payment.findUniqueOrThrow({ where: { bookingId: booking.id } });
        const res = await webhook({
            id: 'evt_late',
            type: 'payment.succeeded',
            providerRef: payment.providerRef,
            amount: 400,
            currency: 'EGP',
        });
        expect(res.status).toBe(200);
        await drainJobs();

        const after = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id }, include: { refunds: true } });
        expect(after).toMatchObject({ status: 'REFUNDED' });
        expect(Number(after.amountRefunded)).toBe(400);
        expect(after.refunds).toEqual([
            expect.objectContaining({ status: 'SUCCEEDED', reason: 'Paid after the booking was released' }),
        ]);
        expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('EXPIRED');
        expect(sentEmails.find((e) => e.subject === 'Refund issued: Consultation')?.text).toContain('400.00 EGP');
    });

    it('cancelling or rejecting a paid booking refunds it in full, once', async () => {
        const a = await prepaid();
        await paid(a.customer, a.booking.id);
        const cancel = await api()
            .post(`/api/v1/bookings/${a.booking.id}/cancel`)
            .set(...bearer(a.customer))
            .send({ reason: 'plans changed' });
        expect(cancel.status).toBe(200);

        const b = await prepaid();
        await paid(b.customer, b.booking.id);
        await api()
            .post(`/api/v1/bookings/${b.booking.id}/reject`)
            .set(...bearer(b.provider))
            .send({ reason: 'fully booked that day' });

        await drainJobs();
        await drainJobs(); // nothing left to do: refunds are not repeated
        for (const id of [a.booking.id, b.booking.id]) {
            const p = await prisma.payment.findUniqueOrThrow({ where: { bookingId: id }, include: { refunds: true } });
            expect(p.status).toBe('REFUNDED');
            expect(p.refunds).toHaveLength(1);
        }
        const view = await api()
            .get(`/api/v1/bookings/${a.booking.id}`)
            .set(...bearer(a.customer));
        expect(view.body.data.payment).toMatchObject({ status: 'REFUNDED', amountRefunded: 400 });
    });

    it('a refund that fails at the provider is retried with the same idempotency key', async () => {
        const { booking, customer } = await prepaid();
        await paid(customer, booking.id);
        await api()
            .post(`/api/v1/bookings/${booking.id}/cancel`)
            .set(...bearer(customer))
            .send({});

        const keys: string[] = [];
        const real = fake();
        const flaky: PaymentGateway = {
            name: 'fake',
            createPayment: (i) => real.createPayment(i),
            parseWebhook: (b, h) => real.parseWebhook(b, h),
            refund: (i) => {
                keys.push(i.idempotencyKey);
                return keys.length === 1 ? Promise.reject(new Error('provider timeout')) : real.refund(i);
            },
        };
        setPaymentGateway(flaky);
        await drainJobs(); // attempt 1 fails and is scheduled for a retry
        const job = await prisma.job.findFirstOrThrow({ where: { name: 'payment.refund' } });
        expect(job).toMatchObject({ status: 'PENDING', attempts: 1 });
        await prisma.job.update({ where: { id: job.id }, data: { runAt: new Date(0) } });
        await drainJobs();

        expect(keys).toHaveLength(2);
        expect(keys[0]).toBe(keys[1]);
        expect((await prisma.payment.findUniqueOrThrow({ where: { bookingId: booking.id } })).status).toBe('REFUNDED');
    });

    it('checkout is refused for bookings that do not need it', async () => {
        const plain = await bookingScenario();
        const res = await api()
            .post('/api/v1/bookings')
            .set(...bearer(plain.customer))
            .send({ serviceId: plain.service.id, startAt: mondayCairo('11:00') });
        expect((await checkout(plain.customer, res.body.data.id)).body.error.code).toBe('PAYMENT_NOT_REQUIRED');

        const { booking, customer } = await prepaid();
        await paid(customer, booking.id);
        expect((await checkout(customer, booking.id)).body.error.code).toBe('ALREADY_PAID');
    });

    it('the development endpoint completes a fake payment through the webhook path', async () => {
        const { booking, customer } = await prepaid({ autoConfirm: true });
        await checkout(customer, booking.id);
        const res = await api()
            .post(`/api/v1/payments/fake/${booking.payment.id}/succeed`)
            .set(...bearer(customer));
        expect(res.status).toBe(200);
        expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('CONFIRMED');
        expect(await prisma.webhookEvent.count()).toBe(1);
    });

    it('prepaid services need payments enabled on the server', async () => {
        const { provider } = await bookingScenario();
        const payments = config.payments as { provider: string };
        payments.provider = 'none';
        try {
            const res = await api()
                .post('/api/v1/services')
                .set(...bearer(provider))
                .send({ name: 'Paid', durationMin: 30, price: 100, requiresPrepayment: true });
            expect(res.status).toBe(422);
            expect(res.body.error.code).toBe('PAYMENTS_DISABLED');
        } finally {
            payments.provider = 'fake';
        }
        const ok = await makeService(provider.id, { requiresPrepayment: true });
        expect(ok.requiresPrepayment).toBe(true);
    });
});

describe('Stripe adapter (offline)', () => {
    const secret = 'whsec_test_secret';
    const gateway = new StripeGateway('sk_test_offline', secret);
    const stripe = new Stripe('sk_test_offline');
    const signed = (event: object) => {
        const payload = JSON.stringify(event);
        return {
            body: Buffer.from(payload),
            headers: { 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret }) },
        };
    };

    it('verifies signatures and normalizes the events this system uses', () => {
        const succeeded = signed({
            id: 'evt_1',
            object: 'event',
            type: 'payment_intent.succeeded',
            data: { object: { id: 'pi_1', object: 'payment_intent', amount_received: 40000, currency: 'egp' } },
        });
        expect(gateway.parseWebhook(succeeded.body, succeeded.headers)).toEqual({
            id: 'evt_1',
            type: 'payment.succeeded',
            providerRef: 'pi_1',
            amount: 400,
            currency: 'EGP',
        });

        const refund = signed({
            id: 'evt_2',
            object: 'event',
            type: 'refund.updated',
            data: { object: { id: 're_1', object: 'refund', status: 'succeeded' } },
        });
        expect(gateway.parseWebhook(refund.body, refund.headers)).toEqual({
            id: 'evt_2',
            type: 'refund.succeeded',
            refundRef: 're_1',
        });

        const other = signed({ id: 'evt_3', object: 'event', type: 'customer.created', data: { object: {} } });
        expect(gateway.parseWebhook(other.body, other.headers)).toEqual({
            id: 'evt_3',
            type: 'ignored',
            providerType: 'customer.created',
        });
    });

    it('rejects a bad signature', () => {
        const { body } = signed({
            id: 'evt_4',
            object: 'event',
            type: 'payment_intent.succeeded',
            data: { object: {} },
        });
        expect(() => gateway.parseWebhook(body, { 'stripe-signature': 't=1,v1=bad' })).toThrow(
            expect.objectContaining({ code: 'INVALID_SIGNATURE' }),
        );
    });

    it('converts amounts to minor units per currency', () => {
        expect(toMinorUnits(400, 'EGP')).toBe(40000);
        expect(toMinorUnits(19.99, 'USD')).toBe(1999);
        expect(toMinorUnits(1500, 'JPY')).toBe(1500);
    });
});
