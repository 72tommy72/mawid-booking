/**
 * P3-2 — authorization matrix: every sensitive route × every kind of caller.
 * Each case gets a fresh world so mutations cannot leak between cases.
 */
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { BookingStatus, Weekday, type User } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { bearer, makeAdmin, makeBooking, makeCustomer, makeProvider, makeService } from './helpers/factories';
import { freezeClock, restoreClock } from './helpers/scenario';

jest.setTimeout(120_000);
beforeAll(() => freezeClock(new Date('2029-12-30T12:00:00Z')));
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

type Actor = 'anonymous' | 'customerOwner' | 'otherCustomer' | 'providerOwner' | 'otherProvider' | 'admin';
const ACTORS: Actor[] = ['anonymous', 'customerOwner', 'otherCustomer', 'providerOwner', 'otherProvider', 'admin'];

async function world() {
    await truncateAll();
    const customerOwner = await makeCustomer();
    const otherCustomer = await makeCustomer();
    const providerOwner = await makeProvider();
    const otherProvider = await makeProvider();
    const admin = await makeAdmin();
    const service = await makeService(providerOwner.id);
    const spareService = await makeService(providerOwner.id, { name: 'Spare' });
    const booking = await makeBooking({
        customerId: customerOwner.id,
        providerId: providerOwner.id,
        serviceId: service.id,
    });
    const done = await makeBooking({
        customerId: customerOwner.id,
        providerId: providerOwner.id,
        serviceId: service.id,
        startAt: new Date('2029-12-01T10:00:00Z'),
        status: BookingStatus.COMPLETED,
    });
    const review = await prisma.review.create({
        data: { bookingId: done.id, userId: customerOwner.id, serviceId: service.id, rating: 5 },
    });
    // keep the service aggregate consistent with the directly inserted review
    await prisma.service.update({ where: { id: service.id }, data: { ratingCount: 1, ratingSum: 5, ratingAvg: 5 } });
    const doneUnreviewed = await makeBooking({
        customerId: customerOwner.id,
        providerId: providerOwner.id,
        serviceId: service.id,
        startAt: new Date('2029-12-02T10:00:00Z'),
        status: BookingStatus.COMPLETED,
    });
    const timeOff = await prisma.timeOff.create({
        data: {
            providerId: providerOwner.id,
            startAt: new Date('2030-02-01T00:00:00Z'),
            endAt: new Date('2030-02-02T00:00:00Z'),
        },
    });
    await prisma.workingHours.create({
        data: { providerId: providerOwner.id, weekday: Weekday.MONDAY, startMinute: 540, endMinute: 1020 },
    });
    const report = await prisma.report.create({
        data: { reporterId: otherCustomer.id, targetType: 'REVIEW', targetId: review.id, reason: 'SPAM' },
    });
    const users: Record<Exclude<Actor, 'anonymous'>, User> = {
        customerOwner,
        otherCustomer,
        providerOwner,
        otherProvider,
        admin,
    };
    return { users, service, spareService, booking, done, doneUnreviewed, review, timeOff, report };
}
type World = Awaited<ReturnType<typeof world>>;

interface Case {
    name: string;
    call: (w: World) => request.Test;
    expect: Record<Actor, number>;
}

const api = () => request(app);
const same = (anonymous: number, rest: number): Record<Actor, number> => ({
    anonymous,
    customerOwner: rest,
    otherCustomer: rest,
    providerOwner: rest,
    otherProvider: rest,
    admin: rest,
});

const CASES: Case[] = [
    { name: 'GET /me', call: () => api().get('/api/v1/me'), expect: same(401, 200) },
    {
        name: 'POST /services',
        call: () => api().post('/api/v1/services').send({ name: 'New', durationMin: 30, price: 10 }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 201,
            otherProvider: 201,
            admin: 403,
        },
    },
    {
        name: 'PATCH /services/:id',
        call: (w) => api().patch(`/api/v1/services/${w.service.id}`).send({ price: 11 }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 200,
            otherProvider: 404,
            admin: 200,
        },
    },
    {
        name: 'DELETE /services/:id',
        call: (w) => api().delete(`/api/v1/services/${w.spareService.id}`),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 204,
            otherProvider: 404,
            admin: 204,
        },
    },
    {
        name: 'PUT /providers/me/working-hours',
        call: () =>
            api()
                .put('/api/v1/providers/me/working-hours')
                .send({ hours: [{ weekday: 'MONDAY', start: '09:00', end: '12:00' }] }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 200,
            otherProvider: 200,
            admin: 403,
        },
    },
    {
        name: 'PATCH /providers/me/profile',
        call: () => api().patch('/api/v1/providers/me/profile').send({ city: 'Cairo' }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 200,
            otherProvider: 200,
            admin: 403,
        },
    },
    {
        name: 'DELETE /providers/me/time-off/:id',
        call: (w) => api().delete(`/api/v1/providers/me/time-off/${w.timeOff.id}`),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 204,
            otherProvider: 404,
            admin: 403,
        },
    },
    {
        name: 'GET /bookings/:id',
        call: (w) => api().get(`/api/v1/bookings/${w.booking.id}`),
        expect: {
            anonymous: 401,
            customerOwner: 200,
            otherCustomer: 404,
            providerOwner: 200,
            otherProvider: 404,
            admin: 200,
        },
    },
    {
        name: 'GET /bookings/:id/events',
        call: (w) => api().get(`/api/v1/bookings/${w.booking.id}/events`),
        expect: {
            anonymous: 401,
            customerOwner: 200,
            otherCustomer: 404,
            providerOwner: 200,
            otherProvider: 404,
            admin: 200,
        },
    },
    {
        name: 'POST /bookings/:id/confirm',
        call: (w) => api().post(`/api/v1/bookings/${w.booking.id}/confirm`),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 404,
            providerOwner: 200,
            otherProvider: 404,
            admin: 403,
        },
    },
    {
        name: 'POST /bookings/:id/reject',
        call: (w) => api().post(`/api/v1/bookings/${w.booking.id}/reject`).send({ reason: 'No capacity' }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 404,
            providerOwner: 200,
            otherProvider: 404,
            admin: 403,
        },
    },
    {
        name: 'POST /bookings/:id/cancel',
        call: (w) => api().post(`/api/v1/bookings/${w.booking.id}/cancel`).send({ reason: 'Changed plans' }),
        expect: {
            anonymous: 401,
            customerOwner: 200,
            otherCustomer: 404,
            providerOwner: 200,
            otherProvider: 404,
            admin: 200,
        },
    },
    {
        name: 'POST /bookings/:id/complete (pending → authorized parties get a state error)',
        call: (w) => api().post(`/api/v1/bookings/${w.booking.id}/complete`),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 404,
            providerOwner: 409,
            otherProvider: 404,
            admin: 403,
        },
    },
    {
        name: 'GET /bookings?as=provider',
        call: () => api().get('/api/v1/bookings?as=provider'),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 200,
            otherProvider: 200,
            admin: 403,
        },
    },
    {
        name: 'PATCH /reviews/:id',
        call: (w) => api().patch(`/api/v1/reviews/${w.review.id}`).send({ rating: 4 }),
        expect: {
            anonymous: 401,
            customerOwner: 200,
            otherCustomer: 404,
            providerOwner: 404,
            otherProvider: 404,
            admin: 404,
        },
    },
    {
        name: 'DELETE /reviews/:id',
        call: (w) => api().delete(`/api/v1/reviews/${w.review.id}`),
        expect: {
            anonymous: 401,
            customerOwner: 204,
            otherCustomer: 404,
            providerOwner: 404,
            otherProvider: 404,
            admin: 204,
        },
    },
    {
        name: 'POST /bookings/:id/review',
        call: (w) => api().post(`/api/v1/bookings/${w.doneUnreviewed.id}/review`).send({ rating: 4 }),
        expect: {
            anonymous: 401,
            customerOwner: 201,
            otherCustomer: 404,
            providerOwner: 403,
            otherProvider: 404,
            admin: 403,
        },
    },
    {
        name: 'POST /me/provider-application',
        call: () => api().post('/api/v1/me/provider-application').send({ businessName: 'My Studio' }),
        expect: {
            anonymous: 401,
            customerOwner: 201,
            otherCustomer: 201,
            providerOwner: 403,
            otherProvider: 403,
            admin: 403,
        },
    },
    {
        name: 'GET /admin/users',
        call: () => api().get('/api/v1/admin/users'),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 403,
            otherProvider: 403,
            admin: 200,
        },
    },
    {
        name: 'GET /admin/users/:id',
        call: (w) => api().get(`/api/v1/admin/users/${w.users.otherCustomer.id}`),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 403,
            otherProvider: 403,
            admin: 200,
        },
    },
    {
        name: 'PATCH /admin/users/:id',
        call: (w) => api().patch(`/api/v1/admin/users/${w.users.otherCustomer.id}`).send({ isActive: false }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 403,
            otherProvider: 403,
            admin: 200,
        },
    },
    {
        name: 'GET /admin/provider-applications',
        call: () => api().get('/api/v1/admin/provider-applications'),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 403,
            otherProvider: 403,
            admin: 200,
        },
    },
    {
        name: 'GET /admin/audit-log',
        call: () => api().get('/api/v1/admin/audit-log'),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 403,
            otherProvider: 403,
            admin: 200,
        },
    },
    {
        name: 'GET /admin/bookings',
        call: () => api().get('/api/v1/admin/bookings'),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 403,
            otherProvider: 403,
            admin: 200,
        },
    },
    {
        name: 'GET /admin/stats',
        call: () => api().get('/api/v1/admin/stats'),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 403,
            otherProvider: 403,
            admin: 200,
        },
    },
    {
        name: 'GET /providers/me/stats',
        call: () => api().get('/api/v1/providers/me/stats'),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 200,
            otherProvider: 200,
            admin: 403,
        },
    },
    { name: 'PATCH /me', call: () => api().patch('/api/v1/me').send({ name: 'Renamed' }), expect: same(401, 200) },
    {
        name: 'GET /admin/categories',
        call: () => api().get('/api/v1/admin/categories'),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 403,
            otherProvider: 403,
            admin: 200,
        },
    },
    {
        name: 'POST /admin/categories',
        call: () => api().post('/api/v1/admin/categories').send({ slug: 'spa', nameEn: 'Spa', nameAr: 'سبا' }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 403,
            otherProvider: 403,
            admin: 201,
        },
    },
    { name: 'GET /me/2fa', call: () => api().get('/api/v1/me/2fa'), expect: same(401, 200) },
    { name: 'GET /me/sessions', call: () => api().get('/api/v1/me/sessions'), expect: same(401, 200) },
    {
        name: 'POST /admin/users/:id/reset-2fa (target without 2FA → state error for the admin)',
        call: (w) =>
            api().post(`/api/v1/admin/users/${w.users.otherCustomer.id}/reset-2fa`).send({ reason: 'ID verified' }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 403,
            otherProvider: 403,
            admin: 409,
        },
    },
    { name: 'GET /me/favorites', call: () => api().get('/api/v1/me/favorites'), expect: same(401, 200) },
    {
        name: 'PUT /me/favorites/providers/:id',
        call: (w) => api().put(`/api/v1/me/favorites/providers/${w.users.providerOwner.id}`),
        expect: {
            anonymous: 401,
            customerOwner: 204,
            otherCustomer: 204,
            providerOwner: 422,
            otherProvider: 204,
            admin: 204,
        },
    },
    {
        name: 'PUT /reviews/:id/reply',
        call: (w) => api().put(`/api/v1/reviews/${w.review.id}/reply`).send({ text: 'Thanks' }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 200,
            otherProvider: 403,
            admin: 403,
        },
    },
    {
        name: 'DELETE /reviews/:id/reply',
        call: (w) => api().delete(`/api/v1/reviews/${w.review.id}/reply`),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 204,
            otherProvider: 403,
            admin: 204,
        },
    },
    {
        name: 'POST /reports (a review; its author cannot, the reporter already did)',
        call: (w) =>
            api().post('/api/v1/reports').send({ targetType: 'REVIEW', targetId: w.review.id, reason: 'SPAM' }),
        expect: {
            anonymous: 401,
            customerOwner: 422,
            otherCustomer: 409,
            providerOwner: 201,
            otherProvider: 201,
            admin: 201,
        },
    },
    {
        name: 'GET /admin/reports',
        call: () => api().get('/api/v1/admin/reports'),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 403,
            otherProvider: 403,
            admin: 200,
        },
    },
    {
        name: 'POST /admin/reports/:id/resolve',
        call: (w) => api().post(`/api/v1/admin/reports/${w.report.id}/resolve`).send({ action: 'dismiss' }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 403,
            otherProvider: 403,
            admin: 200,
        },
    },
    {
        name: 'POST /providers/me/calendar-feed',
        call: () => api().post('/api/v1/providers/me/calendar-feed'),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 200,
            otherProvider: 200,
            admin: 403,
        },
    },
    {
        name: 'POST /services/:id/waitlist (a day with free times → state error)',
        call: (w) => api().post(`/api/v1/services/${w.service.id}/waitlist`).send({ date: '2029-12-31' }),
        expect: {
            anonymous: 401,
            customerOwner: 409,
            otherCustomer: 409,
            providerOwner: 403,
            otherProvider: 409,
            admin: 409,
        },
    },
    { name: 'GET /me/waitlist', call: () => api().get('/api/v1/me/waitlist'), expect: same(401, 200) },
    {
        name: 'GET /me/notification-preferences',
        call: () => api().get('/api/v1/me/notification-preferences'),
        expect: same(401, 200),
    },
    { name: 'GET /me/devices', call: () => api().get('/api/v1/me/devices'), expect: same(401, 200) },
    {
        name: 'POST /providers/me/coupons',
        call: () => api().post('/api/v1/providers/me/coupons').send({ code: 'WELCOME', percentOff: 10 }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 201,
            otherProvider: 201,
            admin: 403,
        },
    },
    {
        name: 'POST /bookings/:id/refunds (unpaid booking → state error for those allowed)',
        call: (w) => api().post(`/api/v1/bookings/${w.booking.id}/refunds`).send({ amount: 10, reason: 'Goodwill' }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 404,
            providerOwner: 409,
            otherProvider: 404,
            admin: 409,
        },
    },
    {
        name: 'POST /providers/me/staff',
        call: () => api().post('/api/v1/providers/me/staff').send({ name: 'Ali Hassan' }),
        expect: {
            anonymous: 401,
            customerOwner: 403,
            otherCustomer: 403,
            providerOwner: 201,
            otherProvider: 201,
            admin: 403,
        },
    },
    {
        name: 'GET /providers/:id/staff (public)',
        call: (w) => api().get(`/api/v1/providers/${w.users.providerOwner.id}/staff`),
        expect: same(200, 200),
    },
];

describe.each(CASES)('$name', ({ call, expect: expected }) => {
    it.each(ACTORS)('%s', async (actor) => {
        const w = await world();
        const req = call(w);
        if (actor !== 'anonymous') req.set(...bearer(w.users[actor]));
        const res = await req;
        expect({ actor, status: res.status }).toEqual({ actor, status: expected[actor] });
    });
});
