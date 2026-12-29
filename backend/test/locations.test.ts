import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { nearbyProviders } from '../src/core/geo';
import { truncateAll } from './helpers/db';
import { bearer, makeAdmin, makeCustomer, makeProvider, makeService } from './helpers/factories';

beforeEach(() => truncateAll());
afterAll(() => prisma.$disconnect());

const api = () => request(app);
const PROFILE = '/api/v1/providers/me/profile';

// Downtown Cairo (Tahrir) and straight-line distances from it
const TAHRIR = '30.0444,31.2357';
const PLACES = {
    zamalek: { latitude: 30.0609, longitude: 31.2197 }, // 2.4 km
    maadi: { latitude: 29.9602, longitude: 31.2569 }, // 9.6 km
    heliopolis: { latitude: 30.0911, longitude: 31.3225 }, // 9.8 km
    alexandria: { latitude: 31.2001, longitude: 29.9187 }, // 180 km
};

/** Four pinned providers plus one without a pin, each with one active service. */
async function cairo() {
    const make = async (name: string, place: keyof typeof PLACES | null, city: string, area: string) => {
        const provider = await makeProvider(
            { name },
            { city, area, ...(place ? PLACES[place] : {}), businessName: `${name} Studio` },
        );
        await makeService(provider.id, { name: `${name} service` });
        return provider;
    };
    return {
        zamalek: await make('Zamalek', 'zamalek', 'Cairo', 'Zamalek'),
        maadi: await make('Maadi', 'maadi', 'Cairo', 'Maadi'),
        heliopolis: await make('Heliopolis', 'heliopolis', 'cairo', 'Heliopolis'),
        alexandria: await make('Alex', 'alexandria', 'Alexandria', 'Smouha'),
        unpinned: await make('Unpinned', null, 'Cairo', 'Maadi'),
    };
}

describe('provider business profile', () => {
    it('a provider reads and edits their profile; null clears a field', async () => {
        const provider = await makeProvider({ name: 'Salma Hassan' });
        const initial = await api()
            .get(PROFILE)
            .set(...bearer(provider));
        expect(initial.status).toBe(200);
        expect(initial.body.data).toEqual({
            businessName: 'Salma Hassan',
            bio: null,
            city: null,
            area: null,
            addressLine: null,
            location: null,
            contactPhone: null,
        });

        const updated = await api()
            .patch(PROFILE)
            .set(...bearer(provider))
            .send({
                businessName: 'Smile Dental Clinic',
                bio: 'Family dentistry',
                city: '  New   Cairo ',
                area: 'Fifth Settlement',
                addressLine: '90th Street, building 12',
                location: { latitude: 30.0074, longitude: 31.4913 },
                contactPhone: '+20 2 2345 6789',
            });
        expect(updated.status).toBe(200);
        expect(updated.body.data).toEqual({
            businessName: 'Smile Dental Clinic',
            bio: 'Family dentistry',
            city: 'New Cairo',
            area: 'Fifth Settlement',
            addressLine: '90th Street, building 12',
            location: { latitude: 30.0074, longitude: 31.4913 },
            contactPhone: '+20 2 2345 6789',
        });

        const cleared = await api()
            .patch(PROFILE)
            .set(...bearer(provider))
            .send({ location: null, bio: null });
        expect(cleared.body.data).toMatchObject({ location: null, bio: null, city: 'New Cairo' });

        const pub = await api().get(`/api/v1/providers/${provider.id}`);
        expect(pub.body.data).toMatchObject({
            name: 'Salma Hassan',
            businessName: 'Smile Dental Clinic',
            city: 'New Cairo',
            location: null,
        });
    });

    it('rejects invalid coordinates, phones and empty updates; only providers have a profile', async () => {
        const provider = await makeProvider();
        const patch = (body: object) =>
            api()
                .patch(PROFILE)
                .set(...bearer(provider))
                .send(body);
        expect((await patch({ location: { latitude: 91, longitude: 31 } })).status).toBe(400);
        expect((await patch({ location: { latitude: 30 } })).status).toBe(400);
        expect((await patch({ contactPhone: 'call me' })).status).toBe(400);
        expect((await patch({})).status).toBe(400);

        const customer = await makeCustomer();
        expect(
            (
                await api()
                    .get(PROFILE)
                    .set(...bearer(customer))
            ).status,
        ).toBe(403);
    });

    it('the database keeps coordinates paired and in range', async () => {
        const provider = await makeProvider();
        await expect(
            prisma.providerProfile.update({ where: { userId: provider.id }, data: { latitude: 30 } }),
        ).rejects.toThrow(/provider_profile_location_check/);
        await expect(
            prisma.providerProfile.update({ where: { userId: provider.id }, data: { latitude: 100, longitude: 30 } }),
        ).rejects.toThrow(/provider_profile_location_check/);
    });

    it('approval creates the profile from the application; a direct role grant uses the account name', async () => {
        const admin = await makeAdmin();
        const applicant = await makeCustomer({ name: 'Karim Nabil' });
        const applied = await api()
            .post('/api/v1/me/provider-application')
            .set(...bearer(applicant))
            .send({ businessName: 'Karim Fitness Studio' });
        await api()
            .post(`/api/v1/admin/provider-applications/${applied.body.data.id as string}/approve`)
            .set(...bearer(admin))
            .send({});
        const approved = await api()
            .get(PROFILE)
            .set(...bearer({ id: applicant.id, role: 'PROVIDER' }));
        expect(approved.body.data.businessName).toBe('Karim Fitness Studio');

        const granted = await makeCustomer({ name: 'Nour Ali' });
        const res = await api()
            .patch(`/api/v1/admin/users/${granted.id}`)
            .set(...bearer(admin))
            .send({ role: 'PROVIDER' });
        expect(res.status).toBe(200);
        expect(await prisma.providerProfile.findUnique({ where: { userId: granted.id } })).toMatchObject({
            businessName: 'Nour Ali',
        });
    });
});

describe('location search', () => {
    it('finds providers near a point, closest first, with their distance', async () => {
        const p = await cairo();
        const near = await api().get(`/api/v1/providers?near=${TAHRIR}&sort=distance`);
        expect(near.status).toBe(200);
        expect(near.body.data.map((x: { id: string; distanceKm: number }) => [x.id, x.distanceKm])).toEqual([
            [p.zamalek.id, 2.4],
            [p.maadi.id, 9.6],
            [p.heliopolis.id, 9.8],
        ]);
        expect(near.body.meta.total).toBe(3);

        const tight = await api().get(`/api/v1/providers?near=${TAHRIR}&radiusKm=9.7&sort=distance`);
        expect(tight.body.data.map((x: { id: string }) => x.id)).toEqual([p.zamalek.id, p.maadi.id]);

        const paged = await api().get(`/api/v1/providers?near=${TAHRIR}&sort=distance&limit=1&page=2`);
        expect(paged.body.data.map((x: { id: string }) => x.id)).toEqual([p.maadi.id]);
        expect(paged.body.meta.total).toBe(3);

        // near without sort keeps the default order (business name) but still reports distances
        const byName = await api().get(`/api/v1/providers?near=${TAHRIR}&radiusKm=50`);
        expect(byName.body.data.map((x: { businessName: string }) => x.businessName)).toEqual([
            'Heliopolis Studio',
            'Maadi Studio',
            'Zamalek Studio',
        ]);
        expect(byName.body.data[0].distanceKm).toBe(9.8);

        const plain = await api().get('/api/v1/providers');
        expect(plain.body.meta.total).toBe(5);
        expect(plain.body.data[0]).not.toHaveProperty('distanceKm');
    });

    it('near search counts only bookable providers matching the category and place (applied before the cap)', async () => {
        const p = await cairo();
        const dental = await prisma.category.create({ data: { slug: 'dental', nameEn: 'Dental', nameAr: 'أسنان' } });
        await makeService(p.maadi.id, { name: 'Cleaning', categoryId: dental.id });
        const idle = await makeProvider({ name: 'Idle' }, { ...PLACES.zamalek, city: 'Cairo' }); // no active service
        await makeService(idle.id, { isActive: false, categoryId: dental.id });

        const origin = { latitude: 30.0444, longitude: 31.2357 };
        expect([...(await nearbyProviders(origin, 50)).keys()]).toEqual([p.zamalek.id, p.maadi.id, p.heliopolis.id]);
        expect([...(await nearbyProviders(origin, 50, { category: 'dental' })).keys()]).toEqual([p.maadi.id]);
        expect([...(await nearbyProviders(origin, 50, { city: 'CAIRO', area: 'heliopolis' })).keys()]).toEqual([
            p.heliopolis.id,
        ]);
        const services = await api().get(`/api/v1/services?near=${TAHRIR}&category=dental&sort=distance`);
        expect(services.body.data.map((s: { name: string }) => s.name)).toEqual(['Cleaning']);
    });

    it('filters by city and area, case-insensitively', async () => {
        const p = await cairo();
        const cairoIds = (await api().get('/api/v1/providers?city=CAIRO')).body.data.map((x: { id: string }) => x.id);
        expect(cairoIds.sort()).toEqual([p.zamalek.id, p.maadi.id, p.heliopolis.id, p.unpinned.id].sort());

        const maadi = await api().get('/api/v1/providers?city=cairo&area=maadi');
        expect(maadi.body.data.map((x: { id: string }) => x.id).sort()).toEqual([p.maadi.id, p.unpinned.id].sort());

        const services = await api().get('/api/v1/services?area=Smouha');
        expect(services.body.data.map((s: { name: string }) => s.name)).toEqual(['Alex service']);
        expect(services.body.data[0].provider).toEqual({
            id: p.alexandria.id,
            name: 'Alex',
            timezone: 'UTC',
            businessName: 'Alex Studio',
            city: 'Alexandria',
            area: 'Smouha',
            avatar: null,
        });
    });

    it('sort=distance needs near; coordinates and radius are validated', async () => {
        for (const qs of [
            'sort=distance',
            'near=30.1',
            'near=95,31',
            'near=30,190',
            `near=${TAHRIR}&radiusKm=0`,
            `near=${TAHRIR}&radiusKm=51`,
        ]) {
            const providers = await api().get(`/api/v1/providers?${qs}`);
            expect([qs, providers.status]).toEqual([qs, 400]);
            const services = await api().get(`/api/v1/services?${qs}`);
            expect([qs, services.status]).toEqual([qs, 400]);
        }
    });

    it('pages services by provider distance, then by name, across providers', async () => {
        const p = await cairo();
        // zamalek: 3 services (+ the one from the fixture = 4), maadi: 1 more (= 2)
        for (const name of ['A cut', 'B shave', 'C color']) await makeService(p.zamalek.id, { name });
        await makeService(p.maadi.id, { name: 'A trim' });
        await makeService(p.maadi.id, { name: 'Archived', isActive: false });

        const page = async (n: number) =>
            (await api().get(`/api/v1/services?near=${TAHRIR}&sort=distance&limit=3&page=${n}`)).body;
        const first = await page(1);
        expect(first.meta.total).toBe(7);
        expect(first.data.map((s: { name: string }) => s.name)).toEqual(['A cut', 'B shave', 'C color']);
        expect(first.data[0].provider.distanceKm).toBe(2.4);
        const second = await page(2);
        expect(second.data.map((s: { name: string }) => s.name)).toEqual([
            'Zamalek service',
            'A trim',
            'Maadi service',
        ]);
        const third = await page(3);
        expect(
            third.data.map((s: { name: string; provider: { distanceKm: number } }) => [s.name, s.provider.distanceKm]),
        ).toEqual([['Heliopolis service', 9.8]]);
        expect((await page(4)).data).toEqual([]);

        // other filters still apply
        const filtered = await api().get(`/api/v1/services?near=${TAHRIR}&sort=distance&q=trim`);
        expect(filtered.body.data.map((s: { name: string }) => s.name)).toEqual(['A trim']);
        expect(filtered.body.meta.total).toBe(1);
    });

    it('text search matches the business name', async () => {
        const provider = await makeProvider({ name: 'Omar Adel' }, { businessName: 'Golden Scissors' });
        await makeService(provider.id, { name: 'Haircut' });
        const services = await api().get('/api/v1/services?q=golden');
        expect(services.body.data.map((s: { name: string }) => s.name)).toEqual(['Haircut']);
        const providers = await api().get('/api/v1/providers?q=scissors');
        expect(providers.body.data.map((x: { name: string }) => x.name)).toEqual(['Omar Adel']);
    });

    it('lists cities and areas that have bookable providers, merging spellings', async () => {
        await cairo();
        const idle = await makeProvider({ name: 'Idle' }, { city: 'Giza', area: 'Dokki' }); // no active service
        await makeService(idle.id, { isActive: false });

        const res = await api().get('/api/v1/providers/cities');
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('public, max-age=300');
        expect(res.body.data).toEqual([
            { city: 'Alexandria', providersCount: 1, areas: [{ area: 'Smouha', providersCount: 1 }] },
            {
                city: 'Cairo',
                providersCount: 4,
                areas: [
                    { area: 'Heliopolis', providersCount: 1 },
                    { area: 'Maadi', providersCount: 2 },
                    { area: 'Zamalek', providersCount: 1 },
                ],
            },
        ]);
    });
});
