import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import type { Prisma } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { bearer, makeAdmin, makeCustomer, makeProvider } from './helpers/factories';

beforeEach(() => truncateAll());
afterAll(() => prisma.$disconnect());
const api = () => request(app);
const body = { name: 'Haircut', durationMin: 30, price: 150 };

describe('services: roles and ownership (P1-4)', () => {
    it('only providers create services, always for themselves', async () => {
        const customer = await makeCustomer();
        const provider = await makeProvider({ name: 'Omar' });
        const other = await makeProvider();

        expect((await api().post('/api/v1/services').send(body)).status).toBe(401);
        expect(
            (
                await api()
                    .post('/api/v1/services')
                    .set(...bearer(customer))
                    .send(body)
            ).status,
        ).toBe(403);

        // a providerId in the body is ignored (stripped), never trusted
        const res = await api()
            .post('/api/v1/services')
            .set(...bearer(provider))
            .send({ ...body, providerId: other.id });
        expect(res.status).toBe(201);
        expect(res.body.data.provider).toEqual({
            id: provider.id,
            name: 'Omar',
            timezone: 'UTC',
            businessName: 'Omar',
            city: null,
            area: null,
            avatar: null,
        });
    });

    it("a provider cannot touch another provider's service (404, no existence leak)", async () => {
        const owner = await makeProvider();
        const intruder = await makeProvider();
        const created = await api()
            .post('/api/v1/services')
            .set(...bearer(owner))
            .send(body);
        const id = created.body.data.id;

        expect(
            (
                await api()
                    .patch(`/api/v1/services/${id}`)
                    .set(...bearer(intruder))
                    .send({ price: 1 })
            ).status,
        ).toBe(404);
        expect(
            (
                await api()
                    .delete(`/api/v1/services/${id}`)
                    .set(...bearer(intruder))
            ).status,
        ).toBe(404);
        expect(
            (
                await api()
                    .patch(`/api/v1/services/${id}`)
                    .set(...bearer(owner))
                    .send({ price: 175.5 })
            ).body.data.price,
        ).toBe(175.5);
    });

    it('admins can moderate any service', async () => {
        const owner = await makeProvider();
        const admin = await makeAdmin();
        const id = (
            await api()
                .post('/api/v1/services')
                .set(...bearer(owner))
                .send(body)
        ).body.data.id;
        expect(
            (
                await api()
                    .delete(`/api/v1/services/${id}`)
                    .set(...bearer(admin))
            ).status,
        ).toBe(204);
    });

    it('public browsing is paginated and exposes only public provider fields (F-07, F-30)', async () => {
        const provider = await makeProvider({ name: 'Dr. Salma' });
        for (let i = 0; i < 3; i++)
            await api()
                .post('/api/v1/services')
                .set(...bearer(provider))
                .send({ ...body, name: `Service ${i}` });

        const page = await api().get('/api/v1/services?limit=2&page=1');
        expect(page.status).toBe(200);
        expect(page.body.data).toHaveLength(2);
        expect(page.body.meta).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
        expect(JSON.stringify(page.body)).not.toMatch(/passwordHash|email/);

        const search = await api().get('/api/v1/services?q=service%202');
        expect(search.body.data.map((s: { name: string }) => s.name)).toEqual(['Service 2']);
    });

    it('validates input and ids', async () => {
        const provider = await makeProvider();
        const bad = await api()
            .post('/api/v1/services')
            .set(...bearer(provider))
            .send({ name: 'X', durationMin: 2, price: -1 });
        expect(bad.status).toBe(400);
        expect((await api().get('/api/v1/services/not-a-uuid')).status).toBe(400);
        expect((await api().get('/api/v1/services/3fa85f64-5717-4562-b3fc-2c963f66afa6')).status).toBe(404);
    });
});

describe('archiving (P5-3)', () => {
    it('DELETE archives: hidden from the catalog and unbookable, history kept, restorable by the owner', async () => {
        const provider = await makeProvider();
        const customer = await makeCustomer();
        const id = (
            await api()
                .post('/api/v1/services')
                .set(...bearer(provider))
                .send(body)
        ).body.data.id;
        await prisma.booking.create({
            data: {
                customerId: customer.id,
                providerId: provider.id,
                serviceId: id,
                priceAmount: 150,
                currency: 'EGP',
                startAt: new Date('2030-01-01T10:00:00Z'),
                endAt: new Date('2030-01-01T10:30:00Z'),
                blockedUntil: new Date('2030-01-01T10:30:00Z'),
            },
        });

        expect(
            (
                await api()
                    .delete(`/api/v1/services/${id}`)
                    .set(...bearer(provider))
            ).status,
        ).toBe(204);
        expect((await api().get('/api/v1/services')).body.data).toHaveLength(0);
        expect((await api().get(`/api/v1/services/${id}`)).status).toBe(404); // public
        expect(
            (
                await api()
                    .get(`/api/v1/services/${id}`)
                    .set(...bearer(provider))
            ).body.data.isActive,
        ).toBe(false); // owner
        expect(await prisma.booking.count({ where: { serviceId: id } })).toBe(1); // history kept

        const mine = await api()
            .get('/api/v1/services/mine')
            .set(...bearer(provider));
        expect(mine.body.data.map((s: { isActive: boolean }) => s.isActive)).toEqual([false]);

        const restored = await api()
            .patch(`/api/v1/services/${id}`)
            .set(...bearer(provider))
            .send({ isActive: true });
        expect(restored.body.data.isActive).toBe(true);
        expect((await api().get('/api/v1/services')).body.data).toHaveLength(1);
    });
});

describe('catalog filters and sorting (P6-1)', () => {
    it('filters by price range and sorts by a whitelisted key, in SQL', async () => {
        const provider = await makeProvider();
        for (const [name, price] of [
            ['B', 300],
            ['A', 100],
            ['C', 200],
        ] as const) {
            await api()
                .post('/api/v1/services')
                .set(...bearer(provider))
                .send({ ...body, name: `Svc ${name}`, price });
        }
        const names = async (qs: string) =>
            (await api().get(`/api/v1/services?${qs}`)).body.data.map((s: { name: string }) => s.name);
        expect(await names('sort=price')).toEqual(['Svc A', 'Svc C', 'Svc B']);
        expect(await names('sort=-price')).toEqual(['Svc B', 'Svc C', 'Svc A']);
        expect(await names('sort=name&minPrice=150&maxPrice=300')).toEqual(['Svc B', 'Svc C']);
        expect((await api().get('/api/v1/services?sort=passwordHash')).status).toBe(400);
        expect((await api().get('/api/v1/services?minPrice=300&maxPrice=100')).status).toBe(400);
    });
});

describe('catalog search (P10-4)', () => {
    async function catalog() {
        const salma = await makeProvider({ name: 'Dr. Salma Hassan' });
        const omar = await makeProvider({ name: 'Omar the Barber' });
        const svc = (providerId: string, data: Partial<Prisma.ServiceUncheckedCreateInput> & { name: string }) =>
            prisma.service.create({ data: { providerId, durationMin: 30, price: 100, ...data } });
        await svc(salma.id, {
            name: 'Dental check-up',
            description: 'Cleaning and x-ray',
            durationMin: 45,
            ratingCount: 2,
            ratingSum: 9,
            ratingAvg: 4.5,
        });
        await svc(salma.id, { name: 'Whitening', durationMin: 90, ratingCount: 1, ratingSum: 3, ratingAvg: 3 });
        await svc(omar.id, { name: 'Haircut', description: 'Includes a hot towel', durationMin: 30 });
        await svc(omar.id, {
            name: 'Beard trim',
            durationMin: 15,
            ratingCount: 4,
            ratingSum: 20,
            ratingAvg: 5,
        });
        return { salma, omar };
    }
    const names = async (qs: string) =>
        (await api().get(`/api/v1/services?${qs}`)).body.data.map((s: { name: string }) => s.name);

    it('matches the service name, its description or the provider name, case-insensitively', async () => {
        await catalog();
        expect(await names('q=DENTAL&sort=name')).toEqual(['Dental check-up']);
        expect(await names('q=x-ray')).toEqual(['Dental check-up']);
        expect(await names('q=barber&sort=name')).toEqual(['Beard trim', 'Haircut']);
        expect(await names('q=towel')).toEqual(['Haircut']);
        expect(await names('q=nothing-like-this')).toEqual([]);
    });

    it('filters by minimum rating and maximum duration; sorts by rating with unrated last', async () => {
        await catalog();
        expect(await names('sort=rating')).toEqual(['Beard trim', 'Dental check-up', 'Whitening', 'Haircut']);
        expect(await names('minRating=4&sort=rating')).toEqual(['Beard trim', 'Dental check-up']);
        expect(await names('maxDuration=30&sort=name')).toEqual(['Beard trim', 'Haircut']);
        expect(await names('q=salma&maxDuration=60&minRating=4')).toEqual(['Dental check-up']);
        expect((await api().get('/api/v1/services?minRating=6')).status).toBe(400);
    });

    it('exposes the rating on every service', async () => {
        await catalog();
        const res = await api().get('/api/v1/services?q=whitening');
        expect(res.body.data[0].rating).toEqual({ average: 3, count: 1 });
        const unrated = await api().get('/api/v1/services?q=haircut');
        expect(unrated.body.data[0].rating).toEqual({ average: null, count: 0 });
    });

    it('lists providers with their active services and a review-weighted rating', async () => {
        const { salma, omar } = await catalog();
        await makeProvider({ name: 'No Services Yet' });
        const res = await api().get('/api/v1/providers');
        expect(res.status).toBe(200);
        expect(res.body.meta.total).toBe(2);
        expect(res.body.data).toEqual([
            expect.objectContaining({
                id: salma.id,
                name: 'Dr. Salma Hassan',
                servicesCount: 2,
                rating: { average: 4, count: 3 },
            }),
            expect.objectContaining({ id: omar.id, servicesCount: 2, rating: { average: 5, count: 4 } }),
        ]);
        const found = await api().get('/api/v1/providers?q=BARB');
        expect(found.body.data.map((p: { name: string }) => p.name)).toEqual(['Omar the Barber']);

        const profile = await api().get(`/api/v1/providers/${salma.id}`);
        expect(profile.body.data).toEqual({
            id: salma.id,
            name: 'Dr. Salma Hassan',
            timezone: 'UTC',
            memberSince: expect.any(String),
            businessName: 'Dr. Salma Hassan',
            bio: null,
            city: null,
            area: null,
            addressLine: null,
            location: null,
            contactPhone: null,
            avatar: null,
            servicesCount: 2,
            rating: { average: 4, count: 3 },
        });
    });
});
