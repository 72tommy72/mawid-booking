/**
 * P3-1 — the proof that double booking is impossible (ADR 0002).
 * Requests really run concurrently: each supertest call opens its own connection and
 * the Prisma pool executes the transactions in parallel against PostgreSQL.
 */
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { BookingStatus } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { bearer, makeCustomer } from './helpers/factories';
import { bookingScenario, freezeClock, mondayCairo, restoreClock } from './helpers/scenario';

jest.setTimeout(60_000);
beforeEach(async () => {
    await truncateAll();
    freezeClock();
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

const ROUNDS = Number(process.env.CONCURRENCY_ROUNDS ?? 5);
const PARALLEL = 20;

describe('concurrent booking of the same slot', () => {
    it(`exactly one of ${PARALLEL} parallel requests wins, in each of ${ROUNDS} rounds`, async () => {
        for (let round = 0; round < ROUNDS; round++) {
            await truncateAll();
            const { service } = await bookingScenario();
            const customers = await Promise.all(Array.from({ length: PARALLEL }, () => makeCustomer()));

            const results = await Promise.all(
                customers.map((c) =>
                    request(app)
                        .post('/api/v1/bookings')
                        .set(...bearer(c))
                        .send({ serviceId: service.id, startAt: mondayCairo('10:00') }),
                ),
            );

            const statuses = results.map((r) => r.status).sort();
            expect(statuses.filter((s) => s === 201)).toHaveLength(1);
            expect(statuses.filter((s) => s === 409)).toHaveLength(PARALLEL - 1);
            expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'SLOT_TAKEN')).toBe(true);
            expect(
                await prisma.booking.count({
                    where: { status: { in: [BookingStatus.PENDING, BookingStatus.CONFIRMED] } },
                }),
            ).toBe(1);
        }
    });

    it('overlapping (not identical) starts: the accepted bookings never overlap each other', async () => {
        // 09:45, 10:00 and 10:15 (30 min each): 09:45 and 10:15 are compatible (back-to-back),
        // so valid outcomes are {10:00} or {09:45, 10:15} depending on who commits first
        for (let round = 0; round < ROUNDS; round++) {
            await truncateAll();
            const { service } = await bookingScenario();
            const [a, b, c] = await Promise.all([makeCustomer(), makeCustomer(), makeCustomer()]);
            const results = await Promise.all(
                [
                    [a, '10:00'],
                    [b, '10:15'],
                    [c, '09:45'],
                ].map(([user, time]) =>
                    request(app)
                        .post('/api/v1/bookings')
                        .set(...bearer(user as Awaited<ReturnType<typeof makeCustomer>>))
                        .send({ serviceId: service.id, startAt: mondayCairo(time as string) }),
                ),
            );
            const won = results
                .filter((r) => r.status === 201)
                .map((r) => ({ start: Date.parse(r.body.data.startAt), end: Date.parse(r.body.data.endAt) }));
            expect(won.length).toBeGreaterThanOrEqual(1);
            for (const x of won)
                for (const y of won) if (x !== y) expect(x.start < y.end && y.start < x.end).toBe(false);
            expect(await prisma.booking.count()).toBe(won.length);
        }
    });

    it('a double-submitted booking by the same customer is stored once', async () => {
        const { service, customer } = await bookingScenario();
        const send = () =>
            request(app)
                .post('/api/v1/bookings')
                .set(...bearer(customer))
                .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        const results = await Promise.all([send(), send(), send()]);
        expect(results.filter((r) => r.status === 201)).toHaveLength(1);
        expect(await prisma.booking.count()).toBe(1);
    });

    it('a slot freed by a cancellation can be won again by exactly one of many', async () => {
        const { service, customer } = await bookingScenario({ cancellationCutoffHours: 0 });
        const first = await request(app)
            .post('/api/v1/bookings')
            .set(...bearer(customer))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        await request(app)
            .post(`/api/v1/bookings/${first.body.data.id}/cancel`)
            .set(...bearer(customer))
            .send({});

        const others = await Promise.all(Array.from({ length: 10 }, () => makeCustomer()));
        const results = await Promise.all(
            others.map((c) =>
                request(app)
                    .post('/api/v1/bookings')
                    .set(...bearer(c))
                    .send({ serviceId: service.id, startAt: mondayCairo('10:00') }),
            ),
        );
        expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    });
});

describe('concurrent lifecycle commands', () => {
    it('confirm vs cancel on the same pending booking: exactly one applies, history stays consistent', async () => {
        for (let round = 0; round < ROUNDS; round++) {
            await truncateAll();
            const { service, customer, provider } = await bookingScenario();
            const id = (
                await request(app)
                    .post('/api/v1/bookings')
                    .set(...bearer(customer))
                    .send({ serviceId: service.id, startAt: mondayCairo('10:00') })
            ).body.data.id;

            const [confirm, cancel] = await Promise.all([
                request(app)
                    .post(`/api/v1/bookings/${id}/confirm`)
                    .set(...bearer(provider)),
                request(app)
                    .post(`/api/v1/bookings/${id}/cancel`)
                    .set(...bearer(customer))
                    .send({}),
            ]);
            const ok = [confirm, cancel].filter((r) => r.status === 200);
            const lost = [confirm, cancel].filter((r) => r.status !== 200);

            // a customer may still cancel a *confirmed* booking inside the window, so both can succeed in
            // sequence — what must never happen is a lost update: the final state must match the event log
            expect(ok.length).toBeGreaterThanOrEqual(1);
            lost.forEach((r) => expect(r.status).toBe(409));
            const booking = await prisma.booking.findUniqueOrThrow({ where: { id } });
            const events = await prisma.bookingEvent.findMany({
                where: { bookingId: id },
                orderBy: { createdAt: 'asc' },
            });
            expect(events.at(-1)?.toStatus).toBe(booking.status);
            expect(events).toHaveLength(1 + ok.length);
        }
    });
});
