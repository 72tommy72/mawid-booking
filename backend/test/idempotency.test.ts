import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { truncateAll } from './helpers/db';
import { bearer, makeCustomer } from './helpers/factories';
import { bookingScenario, freezeClock, mondayCairo, NOW, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    freezeClock();
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

type User = { id: string; role: 'CUSTOMER' | 'PROVIDER' | 'ADMIN' };
const book = (user: User, serviceId: string, at: string, key?: string) => {
    const req = request(app)
        .post('/api/v1/bookings')
        .set(...bearer(user));
    if (key) req.set('Idempotency-Key', key);
    return req.send({ serviceId, startAt: mondayCairo(at) });
};

describe('Idempotency-Key (P10-7)', () => {
    it('a retried request returns the first response instead of booking twice', async () => {
        const { service, customer } = await bookingScenario();
        const first = await book(customer, service.id, '10:00', 'retry-key-0001');
        const retry = await book(customer, service.id, '10:00', 'retry-key-0001');
        expect(first.status).toBe(201);
        expect(retry.status).toBe(201);
        expect(retry.body).toEqual(first.body);
        expect(retry.headers.location).toBe(first.headers.location);
        expect(retry.headers['idempotent-replayed']).toBe('true');
        expect(first.headers['idempotent-replayed']).toBeUndefined();
        expect(await prisma.booking.count()).toBe(1);
    });

    it('concurrent requests with one key create one booking', async () => {
        const { service, customer } = await bookingScenario();
        const results = await Promise.all(
            Array.from({ length: 5 }, () => book(customer, service.id, '10:00', 'same-key-parallel')),
        );
        expect(await prisma.booking.count()).toBe(1);
        for (const r of results) {
            if (r.status === 201) expect(r.body.data.id).toBe(results.find((x) => x.status === 201)?.body.data.id);
            else expect(r.body.error.code).toBe('IDEMPOTENCY_IN_PROGRESS');
        }
    });

    it('the same key with a different request is refused', async () => {
        const { service, customer } = await bookingScenario();
        await book(customer, service.id, '10:00', 'key-for-ten-oclock');
        const other = await book(customer, service.id, '11:00', 'key-for-ten-oclock');
        expect(other.status).toBe(422);
        expect(other.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
        expect(await prisma.booking.count()).toBe(1);
    });

    it('a business error is part of the outcome and replays too', async () => {
        const { service, customer } = await bookingScenario();
        const rival = await makeCustomer();
        const taken = await book(rival, service.id, '10:00');
        const lost = await book(customer, service.id, '10:00', 'lost-the-race-01');
        expect(lost.body.error.code).toBe('SLOT_TAKEN');

        // even after the slot frees up, the same key answers the same way
        await request(app)
            .post(`/api/v1/bookings/${taken.body.data.id as string}/cancel`)
            .set(...bearer(rival))
            .send({});
        const replay = await book(customer, service.id, '10:00', 'lost-the-race-01');
        expect(replay.status).toBe(409);
        expect(replay.body.error.code).toBe('SLOT_TAKEN');
        expect(replay.body.error.requestId).toBe(replay.headers['x-request-id']);
        // a new key is a new attempt
        expect((await book(customer, service.id, '10:00', 'second-attempt-01')).status).toBe(201);
    });

    it('keys are per user and must be well formed', async () => {
        const { service, customer } = await bookingScenario();
        const other = await makeCustomer();
        expect((await book(customer, service.id, '10:00', 'shared-key-value')).status).toBe(201);
        expect((await book(other, service.id, '12:00', 'shared-key-value')).status).toBe(201);

        const bad = await book(customer, service.id, '13:00', 'no spaces!');
        expect(bad.status).toBe(400);
        expect(bad.body.error.code).toBe('INVALID_IDEMPOTENCY_KEY');
    });

    it('a reservation abandoned by a crashed request is taken over', async () => {
        const { service, customer } = await bookingScenario();
        await prisma.idempotencyKey.create({
            data: {
                userId: customer.id,
                key: 'crashed-request-1',
                requestHash: '0'.repeat(64),
                createdAt: new Date(NOW.getTime() - 10 * 60_000),
            },
        });
        // different fingerprint → refused even if abandoned
        const res = await book(customer, service.id, '10:00', 'crashed-request-1');
        expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

        const fingerprintRow = await book(customer, service.id, '10:00', 'fresh-key-00001');
        const row = await prisma.idempotencyKey.findFirstOrThrow({ where: { key: 'fresh-key-00001' } });
        await prisma.idempotencyKey.update({
            where: { id: row.id },
            data: {
                key: 'crashed-request-2',
                completedAt: null,
                responseBody: undefined,
                createdAt: new Date(NOW.getTime() - 10 * 60_000),
            },
        });
        await prisma.booking.deleteMany();
        const takenOver = await book(customer, service.id, '10:00', 'crashed-request-2');
        expect(takenOver.status).toBe(201);
        expect(takenOver.headers['idempotent-replayed']).toBeUndefined();
        expect(fingerprintRow.status).toBe(201);
    });

    it('is documented on the operation', async () => {
        const spec = (await request(app).get('/api-docs.json')).body;
        const params = spec.paths['/api/v1/bookings'].post.parameters as { name: string; in: string }[];
        expect(params).toEqual(
            expect.arrayContaining([expect.objectContaining({ name: 'idempotency-key', in: 'header' })]),
        );
    });
});
