import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { type User } from '../src/generated/prisma/client';
import { type FakeGateway, paymentGateway } from '../src/modules/payments/gateway';
import { truncateAll } from './helpers/db';
import { bearer, makeAdmin, makeCustomer, makeProvider } from './helpers/factories';
import { drainJobs } from './helpers/jobs';
import { bookingScenario, freezeClock, mondayCairo, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    freezeClock();
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

const api = () => request(app);
const refund = (user: User, bookingId: string, body: object, key?: string) => {
    const req = api()
        .post(`/api/v1/bookings/${bookingId}/refunds`)
        .set(...bearer(user));
    if (key) req.set('Idempotency-Key', key);
    return req.send(body);
};

/** A prepaid, auto-confirmed booking of 400 EGP, paid through the fake provider. */
async function paidBooking() {
    const world = await bookingScenario({ requiresPrepayment: true, autoConfirm: true });
    const booked = await api()
        .post('/api/v1/bookings')
        .set(...bearer(world.customer))
        .send({ serviceId: world.service.id, startAt: mondayCairo('10:00') });
    const bookingId = booked.body.data.id as string;
    await api()
        .post(`/api/v1/bookings/${bookingId}/payment`)
        .set(...bearer(world.customer));
    const payment = await prisma.payment.findUniqueOrThrow({ where: { bookingId } });
    const body = JSON.stringify({
        id: `evt_${payment.id}`,
        type: 'payment.succeeded',
        providerRef: payment.providerRef,
        amount: 400,
        currency: 'EGP',
    });
    const paid = await api()
        .post('/api/v1/payments/webhooks/fake')
        .set('Content-Type', 'application/json')
        .set('X-Fake-Signature', (paymentGateway() as FakeGateway).sign(body))
        .send(body);
    expect(paid.status).toBe(200);
    await drainJobs();
    return { ...world, bookingId };
}

describe('partial refunds', () => {
    it('the provider refunds part of a paid booking; the customer hears when the money is back', async () => {
        const { provider, customer, bookingId } = await paidBooking();
        const res = await refund(provider, bookingId, { amount: 100, reason: 'Session ended early' });
        expect(res.status).toBe(201);
        expect(res.body.data).toMatchObject({
            status: 'SUCCEEDED',
            amount: 400,
            amountRefunded: 0,
            refunds: [{ amount: 100, status: 'PENDING', reason: 'Session ended early' }],
        });
        await drainJobs();
        const booking = await api()
            .get(`/api/v1/bookings/${bookingId}`)
            .set(...bearer(customer));
        expect(booking.body.data.status).toBe('CONFIRMED'); // not cancelled
        expect(booking.body.data.payment).toMatchObject({
            status: 'SUCCEEDED',
            amountRefunded: 100,
            refunds: [{ amount: 100, status: 'SUCCEEDED' }],
        });
        const notice = await prisma.notification.findFirst({
            where: { userId: customer.id, type: 'booking.customer.refunded' },
        });
        expect(notice?.body).toContain('100.00 EGP');
        const requested = await prisma.refund.findFirstOrThrow();
        expect(requested.requestedById).toBe(provider.id);

        const tooMuch = await refund(provider, bookingId, { amount: 300.01, reason: 'Too much' });
        expect(tooMuch.status).toBe(422);
        expect(tooMuch.body.error).toMatchObject({ code: 'REFUND_TOO_LARGE', details: { remaining: 300 } });

        // an administrator refunds the rest (audited); the payment is then fully refunded
        const admin = await makeAdmin();
        const rest = await refund(admin, bookingId, { amount: 300, reason: 'Complaint upheld' });
        expect(rest.status).toBe(201);
        await drainJobs();
        const payment = await prisma.payment.findFirstOrThrow({ where: { bookingId } });
        expect(payment.status).toBe('REFUNDED');
        expect(Number(payment.amountRefunded)).toBe(400);
        const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: 'payment.refunded_by_admin' } });
        expect(entry).toMatchObject({ actorId: admin.id, targetId: bookingId });
        expect((await refund(provider, bookingId, { amount: 1, reason: 'More' })).body.error.code).toBe('NOT_PAID');

        // cancelling afterwards refunds nothing more
        await api()
            .post(`/api/v1/bookings/${bookingId}/cancel`)
            .set(...bearer(provider))
            .send({ reason: 'Closed' });
        await drainJobs();
        expect(await prisma.refund.count()).toBe(2);
    });

    it('cancelling after a partial refund returns only the rest', async () => {
        const { provider, bookingId } = await paidBooking();
        await refund(provider, bookingId, { amount: 150, reason: 'Late start' });
        await api()
            .post(`/api/v1/bookings/${bookingId}/cancel`)
            .set(...bearer(provider))
            .send({ reason: 'Closed' });
        await drainJobs();
        const refunds = await prisma.refund.findMany({ orderBy: { createdAt: 'asc' } });
        expect(refunds.map((r) => Number(r.amount)).sort((a, b) => a - b)).toEqual([150, 250]);
    });

    it('a partial refund and a cancellation at the same moment never refund more than was paid', async () => {
        for (let round = 0; round < 3; round++) {
            await truncateAll();
            const { provider, bookingId } = await paidBooking();
            await Promise.all([
                refund(provider, bookingId, { amount: 300, reason: 'Goodwill' }),
                api()
                    .post(`/api/v1/bookings/${bookingId}/cancel`)
                    .set(...bearer(provider))
                    .send({ reason: 'Closed' }),
            ]);
            const refunds = await prisma.refund.findMany();
            const total = refunds.reduce((sum, r) => sum + Number(r.amount), 0);
            expect(total).toBe(400);
        }
    });

    it('only the provider or an admin refunds; a retried request refunds once', async () => {
        const { provider, customer, bookingId } = await paidBooking();
        const asCustomer = await refund(customer, bookingId, { amount: 10, reason: 'Please' });
        expect(asCustomer.status).toBe(403);
        expect(asCustomer.body.error.code).toBe('REFUND_NOT_ALLOWED');
        expect((await refund(await makeProvider(), bookingId, { amount: 10, reason: 'Hello' })).status).toBe(404);
        expect((await refund(await makeCustomer(), bookingId, { amount: 10, reason: 'Hello' })).status).toBe(404);
        expect((await refund(provider, bookingId, { amount: 0, reason: 'Zero' })).status).toBe(400);
        expect((await refund(provider, bookingId, { amount: 10.001, reason: 'Fraction' })).status).toBe(400);

        const first = await refund(provider, bookingId, { amount: 20, reason: 'Goodwill' }, 'refund-key-1');
        const retry = await refund(provider, bookingId, { amount: 20, reason: 'Goodwill' }, 'refund-key-1');
        expect(retry.status).toBe(201);
        expect(retry.headers['idempotent-replayed']).toBe('true');
        expect(retry.body).toEqual(first.body);
        expect(await prisma.refund.count()).toBe(1);
    });

    it('needs a successful online payment', async () => {
        const { provider, service, customer } = await bookingScenario();
        const booked = await api()
            .post('/api/v1/bookings')
            .set(...bearer(customer))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        const res = await refund(provider, booked.body.data.id as string, { amount: 10, reason: 'Nothing paid' });
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('NOT_PAID');

        const prepaid = await bookingScenario({ requiresPrepayment: true });
        const held = await api()
            .post('/api/v1/bookings')
            .set(...bearer(prepaid.customer))
            .send({ serviceId: prepaid.service.id, startAt: mondayCairo('10:00') });
        const unpaid = await refund(prepaid.provider, held.body.data.id as string, { amount: 10, reason: 'Not yet' });
        expect(unpaid.body.error.code).toBe('NOT_PAID');
    });
});
