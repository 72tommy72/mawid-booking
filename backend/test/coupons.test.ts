import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { type User } from '../src/generated/prisma/client';
import { discountCents } from '../src/modules/coupons/coupons.service';
import { truncateAll } from './helpers/db';
import { bearer, makeCustomer, makeProvider, makeService } from './helpers/factories';
import { bookingScenario, freezeClock, mondayCairo, NOW, restoreClock } from './helpers/scenario';
import { completeFinishedBookings } from '../src/jobs/scheduled';

beforeEach(async () => {
    await truncateAll();
    freezeClock();
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

const api = () => request(app);
const createCoupon = (provider: User, body: object) =>
    api()
        .post('/api/v1/providers/me/coupons')
        .set(...bearer(provider))
        .send(body);
const check = (user: User, serviceId: string, code: string) =>
    api()
        .post(`/api/v1/services/${serviceId}/coupon-check`)
        .set(...bearer(user))
        .send({ code });
const book = (user: User, serviceId: string, time: string, couponCode?: string) =>
    api()
        .post('/api/v1/bookings')
        .set(...bearer(user))
        .send({ serviceId, startAt: mondayCairo(time), ...(couponCode ? { couponCode } : {}) });

describe('promo codes: management', () => {
    it('providers create, list, pause and delete their codes', async () => {
        const { provider, service } = await bookingScenario();
        const created = await createCoupon(provider, { code: ' welcome10 ', percentOff: 10, maxRedemptions: 50 });
        expect(created.status).toBe(201);
        expect(created.body.data).toMatchObject({
            code: 'WELCOME10',
            percentOff: 10,
            amountOff: null,
            serviceId: null,
            maxRedemptions: 50,
            maxPerCustomer: 1,
            isActive: true,
            redemptions: 0,
        });
        expect((await createCoupon(provider, { code: 'WELCOME10', amountOff: 50 })).body.error.code).toBe(
            'COUPON_CODE_TAKEN',
        );
        expect((await createCoupon(provider, { code: 'BOTH', percentOff: 10, amountOff: 5 })).status).toBe(400);
        expect((await createCoupon(provider, { code: 'NONE' })).status).toBe(400);
        expect((await createCoupon(provider, { code: 'a b', percentOff: 5 })).status).toBe(400);
        expect(
            (
                await createCoupon(provider, {
                    code: 'DATES',
                    percentOff: 5,
                    validFrom: '2030-02-01T00:00:00Z',
                    validUntil: '2030-01-01T00:00:00Z',
                })
            ).status,
        ).toBe(400);
        const other = await makeProvider();
        const foreign = await makeService(other.id);
        expect((await createCoupon(provider, { code: 'THEIRS', percentOff: 5, serviceId: foreign.id })).status).toBe(
            404,
        );
        const onlyOne = await createCoupon(provider, { code: 'FLAT50', amountOff: 50, serviceId: service.id });
        expect(onlyOne.body.data).toMatchObject({ amountOff: 50, serviceId: service.id });

        const customer = await makeCustomer();
        expect((await createCoupon(customer, { code: 'NOPE', percentOff: 5 })).status).toBe(403);

        const list = await api()
            .get('/api/v1/providers/me/coupons')
            .set(...bearer(provider));
        expect(list.body.data.map((c: { code: string }) => c.code).sort()).toEqual(['FLAT50', 'WELCOME10']);
        expect(
            (
                await api()
                    .get('/api/v1/providers/me/coupons')
                    .set(...bearer(other))
            ).body.data,
        ).toEqual([]);

        const paused = await api()
            .patch(`/api/v1/providers/me/coupons/${created.body.data.id}`)
            .set(...bearer(provider))
            .send({ isActive: false, validUntil: '2030-03-01T00:00:00Z' });
        expect(paused.body.data).toMatchObject({ isActive: false, validUntil: '2030-03-01T00:00:00.000Z' });
        expect(
            (
                await api()
                    .patch(`/api/v1/providers/me/coupons/${created.body.data.id}`)
                    .set(...bearer(other))
                    .send({ isActive: true })
            ).status,
        ).toBe(404);

        // unused: deleted; used: deactivated
        expect(
            (
                await api()
                    .delete(`/api/v1/providers/me/coupons/${created.body.data.id}`)
                    .set(...bearer(provider))
            ).status,
        ).toBe(204);
        expect(await prisma.coupon.count({ where: { id: created.body.data.id } })).toBe(0);
        expect((await book(customer, service.id, '10:00', 'flat50')).status).toBe(201);
        await api()
            .delete(`/api/v1/providers/me/coupons/${onlyOne.body.data.id}`)
            .set(...bearer(provider));
        expect((await prisma.coupon.findUniqueOrThrow({ where: { id: onlyOne.body.data.id } })).isActive).toBe(false);
    });

    it('rejects dates that would end before they start', async () => {
        const { provider } = await bookingScenario();
        const created = await createCoupon(provider, {
            code: 'SPRING',
            percentOff: 5,
            validFrom: '2030-03-01T00:00:00Z',
        });
        const bad = await api()
            .patch(`/api/v1/providers/me/coupons/${created.body.data.id}`)
            .set(...bearer(provider))
            .send({ validUntil: '2030-02-01T00:00:00Z' });
        expect(bad.body.error.code).toBe('INVALID_DATES');
    });
});

describe('promo codes: booking with a code', () => {
    it('checks a code, books with the discount, and counts the use', async () => {
        const { provider, service, customer } = await bookingScenario();
        await createCoupon(provider, { code: 'TEN', percentOff: 10 });
        const quote = await check(customer, service.id, 'ten');
        expect(quote.status).toBe(200);
        expect(quote.body.data).toEqual({ code: 'TEN', price: 400, discount: 40, finalPrice: 360, currency: 'EGP' });

        const booked = await book(customer, service.id, '10:00', 'Ten');
        expect(booked.status).toBe(201);
        expect(booked.body.data).toMatchObject({ price: 360, discount: 40, couponCode: 'TEN' });
        const again = await book(customer, service.id, '11:00', 'TEN');
        expect(again.status).toBe(422);
        expect(again.body.error).toMatchObject({ code: 'COUPON_INVALID', details: { reason: 'ALREADY_USED' } });

        // cancelling gives the use back
        await api()
            .post(`/api/v1/bookings/${booked.body.data.id}/cancel`)
            .set(...bearer(customer))
            .send({});
        expect((await book(customer, service.id, '11:00', 'TEN')).status).toBe(201);
        const list = await api()
            .get('/api/v1/providers/me/coupons')
            .set(...bearer(provider));
        expect(list.body.data[0].redemptions).toBe(1);
        // the cancelled booking keeps its discount for the record
        const cancelled = await prisma.booking.findUniqueOrThrow({ where: { id: booked.body.data.id } });
        expect(Number(cancelled.discountAmount)).toBe(40);
    });

    it('a completed or missed visit keeps its use of the code', async () => {
        const { provider, service, customer } = await bookingScenario({ autoConfirm: true });
        await createCoupon(provider, { code: 'ONLYONCE', percentOff: 10, maxRedemptions: 1 });
        const booked = await book(customer, service.id, '10:00', 'ONLYONCE');
        expect(booked.status).toBe(201);
        // after the appointment the scheduler completes it
        freezeClock(new Date(mondayCairo('11:00')));
        await completeFinishedBookings();
        expect((await prisma.booking.findUniqueOrThrow({ where: { id: booked.body.data.id } })).status).toBe(
            'COMPLETED',
        );
        expect(await prisma.couponRedemption.count()).toBe(1);
        freezeClock();
        expect((await check(await makeCustomer(), service.id, 'ONLYONCE')).body.error.details.reason).toBe('USED_UP');
    });

    it('explains why a code does not work', async () => {
        const { provider, service, customer } = await bookingScenario();
        const other = await makeService(provider.id, { name: 'Other' });
        await createCoupon(provider, { code: 'PAUSED', percentOff: 5 }).then((r) =>
            prisma.coupon.update({ where: { id: r.body.data.id }, data: { isActive: false } }),
        );
        await createCoupon(provider, { code: 'LATER', percentOff: 5, validFrom: '2030-02-01T00:00:00Z' });
        await createCoupon(provider, { code: 'OVER', percentOff: 5, validUntil: NOW.toISOString() });
        await createCoupon(provider, { code: 'OTHERONLY', percentOff: 5, serviceId: other.id });
        await createCoupon(provider, { code: 'ONCE', percentOff: 5, maxRedemptions: 1 });
        const reason = async (code: string) => (await check(customer, service.id, code)).body.error?.details?.reason;
        expect(await reason('MISSING')).toBe('NOT_FOUND');
        expect(await reason('PAUSED')).toBe('INACTIVE');
        expect(await reason('LATER')).toBe('NOT_STARTED');
        expect(await reason('OVER')).toBe('EXPIRED');
        expect(await reason('OTHERONLY')).toBe('NOT_APPLICABLE');
        expect((await book(await makeCustomer(), service.id, '10:00', 'ONCE')).status).toBe(201);
        expect(await reason('ONCE')).toBe('USED_UP');
        // another provider's code is unknown here
        const elsewhere = await makeProvider();
        await createCoupon(elsewhere, { code: 'THEIRS', percentOff: 50 });
        expect(await reason('THEIRS')).toBe('NOT_FOUND');
        expect((await check(customer, '00000000-0000-4000-8000-000000000000', 'ONCE')).status).toBe(404);
    });

    it('a code that makes a prepaid visit free needs no payment', async () => {
        const { provider, service, customer } = await bookingScenario({ requiresPrepayment: true, autoConfirm: true });
        await createCoupon(provider, { code: 'FREE', percentOff: 100 });
        await createCoupon(provider, { code: 'HALF', percentOff: 50, maxPerCustomer: 5 });
        const free = await book(customer, service.id, '10:00', 'FREE');
        expect(free.body.data).toMatchObject({ status: 'CONFIRMED', price: 0, discount: 400, payment: null });
        const half = await book(customer, service.id, '11:00', 'HALF');
        expect(half.body.data).toMatchObject({
            status: 'AWAITING_PAYMENT',
            price: 200,
            payment: { amount: 200, refunds: [] },
        });
    });

    it('never goes over the limit when customers book at the same moment', async () => {
        const { provider, service } = await bookingScenario();
        await createCoupon(provider, { code: 'LAST', amountOff: 25, maxRedemptions: 1 });
        const [a, b] = [await makeCustomer(), await makeCustomer()];
        const results = await Promise.all([book(a, service.id, '10:00', 'LAST'), book(b, service.id, '11:00', 'LAST')]);
        expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
        expect(await prisma.couponRedemption.count()).toBe(1);
    });

    it('computes discounts in whole minor units, never above the price', () => {
        expect(discountCents({ percentOff: 15, amountOff: null }, 33_333)).toBe(5000);
        expect(discountCents({ percentOff: null, amountOff: 99 as never }, 5000)).toBe(5000);
    });
});
