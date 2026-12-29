import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { BookingStatus } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { bearer, makeAdmin, makeBooking, makeCustomer, makeProvider, makeService } from './helpers/factories';

beforeEach(() => truncateAll());
afterAll(() => prisma.$disconnect());

const api = () => request(app);

async function categories() {
    const clinics = await prisma.category.create({
        data: { slug: 'clinics', nameEn: 'Clinics', nameAr: 'عيادات', icon: 'stethoscope', sortOrder: 10 },
    });
    const barber = await prisma.category.create({
        data: { slug: 'barber', nameEn: 'Barbers', nameAr: 'حلاقين', icon: 'scissors', sortOrder: 5 },
    });
    const old = await prisma.category.create({
        data: { slug: 'old', nameEn: 'Old', nameAr: 'قديم', isActive: false },
    });
    return { clinics, barber, old };
}

describe('categories (catalog sections)', () => {
    it('lists active categories in display order with bookable-service counts', async () => {
        const { clinics, barber, old } = await categories();
        const salma = await makeProvider();
        const gone = await makeProvider({ isActive: false });
        await makeService(salma.id, { categoryId: clinics.id });
        await makeService(salma.id, { categoryId: clinics.id, name: 'Archived', isActive: false });
        await makeService(gone.id, { categoryId: clinics.id }); // inactive provider: not bookable
        await makeService(salma.id, { categoryId: old.id });

        const res = await api().get('/api/v1/categories');
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('public, max-age=300');
        expect(res.body.data).toEqual([
            {
                id: barber.id,
                slug: 'barber',
                name: { en: 'Barbers', ar: 'حلاقين' },
                icon: 'scissors',
                sortOrder: 5,
                isActive: true,
                servicesCount: 0,
            },
            expect.objectContaining({ slug: 'clinics', name: { en: 'Clinics', ar: 'عيادات' }, servicesCount: 1 }),
        ]);
    });

    it('admins create, rename and deactivate categories; slugs are unique and URL-safe', async () => {
        const admin = await makeAdmin();
        const created = await api()
            .post('/api/v1/admin/categories')
            .set(...bearer(admin))
            .send({ slug: 'Fitness', nameEn: 'Fitness', nameAr: 'لياقة', icon: 'dumbbell' });
        expect(created.status).toBe(201);
        expect(created.body.data).toMatchObject({ slug: 'fitness', isActive: true, sortOrder: 0 });

        const dup = await api()
            .post('/api/v1/admin/categories')
            .set(...bearer(admin))
            .send({ slug: 'fitness', nameEn: 'Gyms', nameAr: 'جيم' });
        expect(dup.status).toBe(409);
        expect(dup.body.error.code).toBe('CATEGORY_SLUG_TAKEN');

        const badSlug = await api()
            .post('/api/v1/admin/categories')
            .set(...bearer(admin))
            .send({ slug: 'fit ness!', nameEn: 'X', nameAr: 'X' });
        expect(badSlug.status).toBe(400);

        const id = created.body.data.id as string;
        const renamed = await api()
            .patch(`/api/v1/admin/categories/${id}`)
            .set(...bearer(admin))
            .send({ nameEn: 'Fitness & gyms', isActive: false });
        expect(renamed.body.data).toMatchObject({ name: { en: 'Fitness & gyms', ar: 'لياقة' }, isActive: false });
        expect((await api().get('/api/v1/categories')).body.data).toEqual([]);
        const all = await api()
            .get('/api/v1/admin/categories')
            .set(...bearer(admin));
        expect(all.body.data).toHaveLength(1);

        const customer = await makeCustomer();
        expect(
            (
                await api()
                    .post('/api/v1/admin/categories')
                    .set(...bearer(customer))
                    .send({ slug: 'x', nameEn: 'X', nameAr: 'X' })
            ).status,
        ).toBe(403);
    });

    it('providers file services under an active category, or none', async () => {
        const { clinics, old } = await categories();
        const provider = await makeProvider();
        const body = { name: 'Check-up', durationMin: 30, price: 300 };

        const created = await api()
            .post('/api/v1/services')
            .set(...bearer(provider))
            .send({ ...body, categoryId: clinics.id });
        expect(created.body.data.category).toEqual({
            id: clinics.id,
            slug: 'clinics',
            name: { en: 'Clinics', ar: 'عيادات' },
        });

        const inactive = await api()
            .post('/api/v1/services')
            .set(...bearer(provider))
            .send({ ...body, categoryId: old.id });
        expect(inactive.status).toBe(422);
        expect(inactive.body.error.code).toBe('INVALID_CATEGORY');

        const cleared = await api()
            .patch(`/api/v1/services/${created.body.data.id as string}`)
            .set(...bearer(provider))
            .send({ categoryId: null });
        expect(cleared.body.data.category).toBeNull();
    });

    it('the catalog filters by category, instant confirmation and prepayment', async () => {
        const { clinics, barber } = await categories();
        const salma = await makeProvider({ name: 'Dr. Salma' });
        const omar = await makeProvider({ name: 'Omar' });
        await makeService(salma.id, { name: 'Consultation', categoryId: clinics.id });
        await makeService(omar.id, { name: 'Haircut', categoryId: barber.id, autoConfirm: true });
        await makeService(omar.id, { name: 'Groom package', categoryId: barber.id, requiresPrepayment: true });
        const names = async (qs: string) =>
            (await api().get(`/api/v1/services?sort=name&${qs}`)).body.data.map((s: { name: string }) => s.name);

        expect(await names('category=barber')).toEqual(['Groom package', 'Haircut']);
        expect(await names('instantConfirmation=true')).toEqual(['Haircut']);
        expect(await names('prepaid=true')).toEqual(['Groom package']);
        expect(await names('category=barber&prepaid=false')).toEqual(['Haircut']);
        expect(await names('category=unknown')).toEqual([]);

        const providers = await api().get('/api/v1/providers?category=clinics');
        expect(providers.body.data.map((p: { name: string }) => p.name)).toEqual(['Dr. Salma']);
    });
});

describe('review summary', () => {
    it('the reviews list carries the star distribution', async () => {
        const provider = await makeProvider();
        const service = await makeService(provider.id);
        let day = 1;
        for (const rating of [5, 5, 4, 2]) {
            const customer = await makeCustomer();
            const booking = await makeBooking({
                customerId: customer.id,
                providerId: provider.id,
                serviceId: service.id,
                startAt: new Date(Date.UTC(2029, 0, day++, 10)),
                status: BookingStatus.COMPLETED,
            });
            await prisma.review.create({
                data: { bookingId: booking.id, userId: customer.id, serviceId: service.id, rating },
            });
        }
        const res = await api().get(`/api/v1/services/${service.id}/reviews?limit=2`);
        expect(res.body.meta).toMatchObject({
            total: 4,
            distribution: { '1': 0, '2': 1, '3': 0, '4': 1, '5': 2 },
        });
        expect(res.body.data).toHaveLength(2);
    });
});
