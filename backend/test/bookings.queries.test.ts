import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { BookingStatus } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { bearer, makeBooking, makeCustomer, makeProvider, makeService } from './helpers/factories';

beforeEach(() => truncateAll());
afterAll(() => prisma.$disconnect());
const api = () => request(app);

async function seed() {
    const provider = await makeProvider();
    const service = await makeService(provider.id);
    const alice = await makeCustomer({ name: 'Alice' });
    const bob = await makeCustomer({ name: 'Bob' });
    const at = (day: number, hour: number) => new Date(Date.UTC(2030, 0, day, hour));
    for (let day = 1; day <= 5; day++) {
        await makeBooking({
            customerId: alice.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: at(day, 9),
            status: day === 3 ? BookingStatus.CANCELLED : BookingStatus.CONFIRMED,
        });
        await makeBooking({ customerId: bob.id, providerId: provider.id, serviceId: service.id, startAt: at(day, 11) });
    }
    return { provider, alice, bob };
}

describe('GET /api/v1/bookings (P2-8)', () => {
    it('customers see only their own bookings', async () => {
        const { alice } = await seed();
        const res = await api()
            .get('/api/v1/bookings')
            .set(...bearer(alice));
        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(5);
        expect(new Set(res.body.data.map((b: { customer: { name: string } }) => b.customer.name))).toEqual(
            new Set(['Alice']),
        );
    });

    it('providers see their schedule, filterable by status and date range', async () => {
        const { provider } = await seed();
        const all = await api()
            .get('/api/v1/bookings?as=provider&limit=100')
            .set(...bearer(provider));
        expect(all.body.data).toHaveLength(10);
        const active = await api()
            .get(
                '/api/v1/bookings?as=provider&status=pending,confirmed&from=2030-01-02T00:00:00Z&to=2030-01-04T00:00:00Z',
            )
            .set(...bearer(provider));
        expect(active.body.data.map((b: { startAt: string }) => b.startAt)).toEqual([
            '2030-01-02T09:00:00.000Z',
            '2030-01-02T11:00:00.000Z',
            '2030-01-03T11:00:00.000Z',
        ]);
    });

    it('only providers can ask for a schedule', async () => {
        const { alice } = await seed();
        expect(
            (
                await api()
                    .get('/api/v1/bookings?as=provider')
                    .set(...bearer(alice))
            ).status,
        ).toBe(403);
    });

    it('keyset pagination walks every booking exactly once, in both orders', async () => {
        const { provider } = await seed();
        for (const order of ['asc', 'desc']) {
            const seen: string[] = [];
            let cursor: string | null = null;
            do {
                const res: request.Response = await api()
                    .get(`/api/v1/bookings?as=provider&limit=3&order=${order}${cursor ? `&cursor=${cursor}` : ''}`)
                    .set(...bearer(provider));
                seen.push(...res.body.data.map((b: { id: string }) => b.id));
                cursor = res.body.meta.nextCursor;
            } while (cursor);
            expect(seen).toHaveLength(10);
            expect(new Set(seen).size).toBe(10);
        }
    });

    it('rejects a malformed cursor or status', async () => {
        const { alice } = await seed();
        expect(
            (
                await api()
                    .get('/api/v1/bookings?cursor=garbage')
                    .set(...bearer(alice))
            ).status,
        ).toBe(400);
        expect(
            (
                await api()
                    .get('/api/v1/bookings?status=LOST')
                    .set(...bearer(alice))
            ).status,
        ).toBe(400);
    });
});
