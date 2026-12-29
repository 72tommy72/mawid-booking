import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { BookingStatus, type User } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { bearer, makeAdmin, makeBooking, makeCustomer, makeProvider, makeService } from './helpers/factories';

beforeEach(() => truncateAll());
afterAll(() => prisma.$disconnect());
const api = () => request(app);

let day = 0;
/** A booking of `service` by `customer` in the given status (distinct times, so no overlap). */
async function visit(customer: User, service: { id: string; providerId: string }, status: BookingStatus) {
    day += 1;
    return makeBooking({
        customerId: customer.id,
        providerId: service.providerId,
        serviceId: service.id,
        startAt: new Date(Date.UTC(2029, 0, 1 + (day % 300), 10)),
        status,
    });
}

async function setup() {
    const provider = await makeProvider();
    const service = await makeService(provider.id);
    const customer = await makeCustomer({ name: 'Mona' });
    return { provider, service, customer };
}

const review = (user: User, bookingId: string, body: object) =>
    api()
        .post(`/api/v1/bookings/${bookingId}/review`)
        .set(...bearer(user))
        .send(body);

const rating = async (serviceId: string) =>
    (await api().get(`/api/v1/services/${serviceId}`)).body.data.rating as { average: number | null; count: number };

describe('reviews of completed bookings (P10-3)', () => {
    it("the booking's customer reviews it once; the service rating follows", async () => {
        const { service, customer } = await setup();
        const booking = await visit(customer, service, BookingStatus.COMPLETED);

        const res = await review(customer, booking.id, { rating: 4, comment: 'Kind and on time' });
        expect(res.status).toBe(201);
        expect(res.headers.location).toBe(`/api/v1/reviews/${res.body.data.id}`);
        expect(res.body.data).toMatchObject({
            bookingId: booking.id,
            serviceId: service.id,
            rating: 4,
            comment: 'Kind and on time',
            author: { id: customer.id, name: 'Mona' },
        });
        expect(await rating(service.id)).toEqual({ average: 4, count: 1 });

        const again = await review(customer, booking.id, { rating: 5 });
        expect(again.status).toBe(409);
        expect(again.body.error.code).toBe('ALREADY_REVIEWED');

        const view = await api()
            .get(`/api/v1/bookings/${booking.id}`)
            .set(...bearer(customer));
        expect(view.body.data.reviewId).toBe(res.body.data.id);
        expect(view.body.data.allowedActions).not.toContain('review');
    });

    it('each completed visit can be reviewed; the average is exact', async () => {
        const { service, customer } = await setup();
        const other = await makeCustomer();
        for (const [who, stars] of [
            [customer, 5],
            [customer, 4],
            [other, 4],
        ] as const) {
            const b = await visit(who, service, BookingStatus.COMPLETED);
            expect((await review(who, b.id, { rating: stars })).status).toBe(201);
        }
        expect(await rating(service.id)).toEqual({ average: 4.33, count: 3 });
    });

    it('only completed bookings can be reviewed, and only by their customer', async () => {
        const { service, customer, provider } = await setup();
        const admin = await makeAdmin();
        const stranger = await makeCustomer();

        for (const status of [BookingStatus.PENDING, BookingStatus.CONFIRMED, BookingStatus.CANCELLED]) {
            const b = await visit(customer, service, status);
            const res = await review(customer, b.id, { rating: 5 });
            expect(res.status).toBe(422);
            expect(res.body.error.code).toBe('BOOKING_NOT_COMPLETED');
        }

        const done = await visit(customer, service, BookingStatus.COMPLETED);
        expect((await review(stranger, done.id, { rating: 1 })).status).toBe(404);
        for (const notCustomer of [provider, admin]) {
            const res = await review(notCustomer, done.id, { rating: 5 });
            expect(res.status).toBe(403);
            expect(res.body.error.code).toBe('REVIEW_NOT_ALLOWED');
        }
        const view = await api()
            .get(`/api/v1/bookings/${done.id}`)
            .set(...bearer(customer));
        expect(view.body.data.allowedActions).toContain('review');
        expect(view.body.data.reviewId).toBeNull();
    });

    it('rating must be an integer from 1 to 5', async () => {
        const { service, customer } = await setup();
        const b = await visit(customer, service, BookingStatus.COMPLETED);
        for (const bad of [0, 6, 4.5, '5']) {
            expect((await review(customer, b.id, { rating: bad })).status).toBe(400);
        }
    });

    it('concurrent reviews keep the aggregate exact, and a duplicate loses cleanly', async () => {
        const { service } = await setup();
        const customers = await Promise.all(Array.from({ length: 8 }, () => makeCustomer()));
        const bookings: { id: string }[] = [];
        for (const c of customers) bookings.push(await visit(c, service, BookingStatus.COMPLETED));
        const results = await Promise.all([
            ...customers.map((c, i) => review(c, bookings[i].id, { rating: (i % 5) + 1 })),
            review(customers[0], bookings[0].id, { rating: 5 }), // duplicate
        ]);
        expect(results.filter((r) => r.status === 201)).toHaveLength(8);
        expect(results.filter((r) => r.status === 409)).toHaveLength(1);

        const sum = [1, 2, 3, 4, 5, 1, 2, 3].reduce((a, b) => a + b, 0);
        const row = await prisma.service.findUniqueOrThrow({ where: { id: service.id } });
        expect(row).toMatchObject({ ratingCount: 8, ratingSum: sum });
        expect(Number(row.ratingAvg)).toBe(Math.round((sum / 8) * 100) / 100);
    });

    it('editing a rating and deleting a review update the aggregate; only the author edits', async () => {
        const { service, customer } = await setup();
        const admin = await makeAdmin();
        const other = await makeCustomer();
        const b1 = await visit(customer, service, BookingStatus.COMPLETED);
        const b2 = await visit(other, service, BookingStatus.COMPLETED);
        const r1 = (await review(customer, b1.id, { rating: 2 })).body.data;
        const r2 = (await review(other, b2.id, { rating: 4 })).body.data;
        expect(await rating(service.id)).toEqual({ average: 3, count: 2 });

        const notAuthor = await api()
            .patch(`/api/v1/reviews/${r1.id}`)
            .set(...bearer(other))
            .send({ rating: 5 });
        expect(notAuthor.status).toBe(404);
        const byAdmin = await api()
            .patch(`/api/v1/reviews/${r1.id}`)
            .set(...bearer(admin))
            .send({ rating: 5 });
        expect(byAdmin.status).toBe(404);

        const edited = await api()
            .patch(`/api/v1/reviews/${r1.id}`)
            .set(...bearer(customer))
            .send({ rating: 5, comment: 'Better on second thought' });
        expect(edited.body.data).toMatchObject({ rating: 5, comment: 'Better on second thought' });
        expect(await rating(service.id)).toEqual({ average: 4.5, count: 2 });

        // comment-only edits leave the aggregate alone
        await api()
            .patch(`/api/v1/reviews/${r1.id}`)
            .set(...bearer(customer))
            .send({ comment: 'Great' });
        expect(await rating(service.id)).toEqual({ average: 4.5, count: 2 });

        expect(
            (
                await api()
                    .delete(`/api/v1/reviews/${r2.id}`)
                    .set(...bearer(customer))
            ).status,
        ).toBe(404);
        expect(
            (
                await api()
                    .delete(`/api/v1/reviews/${r2.id}`)
                    .set(...bearer(admin))
            ).status,
        ).toBe(204);
        expect(await rating(service.id)).toEqual({ average: 5, count: 1 });
        await api()
            .delete(`/api/v1/reviews/${r1.id}`)
            .set(...bearer(customer));
        expect(await rating(service.id)).toEqual({ average: null, count: 0 });
    });

    it('lists the reviews of a service, newest first, publicly', async () => {
        const { service, customer } = await setup();
        const b1 = await visit(customer, service, BookingStatus.COMPLETED);
        const b2 = await visit(customer, service, BookingStatus.COMPLETED);
        await review(customer, b1.id, { rating: 3, comment: 'first' });
        await new Promise((r) => setTimeout(r, 5));
        await review(customer, b2.id, { rating: 5, comment: 'second' });

        const res = await api().get(`/api/v1/services/${service.id}/reviews`);
        expect(res.status).toBe(200);
        expect(res.body.data.map((r: { comment: string }) => r.comment)).toEqual(['second', 'first']);
        expect(res.body.meta.total).toBe(2);
        expect(JSON.stringify(res.body)).not.toMatch(/email|phone/);
    });

    it('the old per-service endpoint is gone', async () => {
        const { service, customer } = await setup();
        const res = await api()
            .post(`/api/v1/services/${service.id}/reviews`)
            .set(...bearer(customer))
            .send({ rating: 5 });
        expect(res.status).toBe(404);
    });
});
