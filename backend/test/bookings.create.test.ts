import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { truncateAll } from './helpers/db';
import { bearer, makeCustomer } from './helpers/factories';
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
const book = (user: Parameters<typeof bearer>[0], body: object) =>
    api()
        .post('/api/v1/bookings')
        .set(...bearer(user))
        .send(body);

describe('POST /api/v1/bookings (P2-5)', () => {
    it('creates a PENDING booking with provider and price taken from the service', async () => {
        const { service, customer, provider } = await bookingScenario();
        const res = await book(customer, {
            serviceId: service.id,
            startAt: mondayCairo('10:00'),
            notes: 'First visit',
            providerId: 'ignored',
            price: 1,
        });
        expect(res.status).toBe(201);
        expect(res.body.data).toMatchObject({
            status: 'PENDING',
            startAt: '2030-01-07T08:00:00.000Z',
            endAt: '2030-01-07T08:30:00.000Z',
            price: 400,
            currency: 'EGP',
            notes: 'First visit',
            provider: { id: provider.id, name: 'Dr. Salma', timezone: 'Africa/Cairo' },
            customer: { id: customer.id, name: 'Mona' },
        });
        expect(res.body.data.customer.phone).toBeUndefined(); // contact details are for the provider
        const events = await prisma.bookingEvent.findMany({ where: { bookingId: res.body.data.id } });
        expect(events.map((e) => e.type)).toEqual(['CREATED']);
    });

    it('auto-confirming services confirm immediately and record both events', async () => {
        const { service, customer } = await bookingScenario({ autoConfirm: true });
        const res = await book(customer, { serviceId: service.id, startAt: mondayCairo('10:00') });
        expect(res.body.data.status).toBe('CONFIRMED');
        expect(res.body.data.confirmedAt).toEqual(expect.any(String));
        const events = await prisma.bookingEvent.findMany({
            where: { bookingId: res.body.data.id },
            orderBy: { createdAt: 'asc' },
        });
        expect(events.map((e) => e.type).sort()).toEqual(['CONFIRMED', 'CREATED']);
    });

    it('keeps the price at booking time when the service price changes later', async () => {
        const { service, customer } = await bookingScenario();
        const res = await book(customer, { serviceId: service.id, startAt: mondayCairo('10:00') });
        await prisma.service.update({ where: { id: service.id }, data: { price: 999 } });
        const again = await api()
            .get(`/api/v1/bookings/${res.body.data.id}`)
            .set(...bearer(customer));
        expect(again.body.data.price).toBe(400);
    });

    it.each([
        ['outside working hours', '08:30', 'OUTSIDE_WORKING_HOURS'],
        ['running past the end of the window', '16:45', 'OUTSIDE_WORKING_HOURS'],
    ])('rejects a booking %s (422)', async (_label, time, code) => {
        const { service, customer } = await bookingScenario();
        const res = await book(customer, { serviceId: service.id, startAt: mondayCairo(time) });
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe(code);
    });

    it('enforces lead time, horizon and whole minutes', async () => {
        const { service, customer } = await bookingScenario();
        freezeClock(new Date('2030-01-07T07:30:00Z')); // Monday 09:30 Cairo
        expect((await book(customer, { serviceId: service.id, startAt: mondayCairo('10:00') })).body.error.code).toBe(
            'TOO_SOON',
        );
        freezeClock();
        expect((await book(customer, { serviceId: service.id, startAt: '2030-06-03T08:00:00Z' })).body.error.code).toBe(
            'TOO_FAR_AHEAD',
        );
        expect((await book(customer, { serviceId: service.id, startAt: '2030-01-07T08:00:30Z' })).body.error.code).toBe(
            'INVALID_START_TIME',
        );
    });

    it('rejects time off (422) and a taken slot (409 SLOT_TAKEN)', async () => {
        const { service, customer, provider } = await bookingScenario();
        await prisma.timeOff.create({
            data: {
                providerId: provider.id,
                startAt: new Date(mondayCairo('12:00')),
                endAt: new Date(mondayCairo('13:00')),
            },
        });
        expect((await book(customer, { serviceId: service.id, startAt: mondayCairo('12:30') })).body.error.code).toBe(
            'PROVIDER_UNAVAILABLE',
        );

        expect((await book(customer, { serviceId: service.id, startAt: mondayCairo('10:00') })).status).toBe(201);
        const other = await makeCustomer();
        const taken = await book(other, { serviceId: service.id, startAt: mondayCairo('10:15') });
        expect(taken.status).toBe(409);
        expect(taken.body.error.code).toBe('SLOT_TAKEN');
    });

    it('a customer cannot hold two overlapping bookings, even with different providers', async () => {
        const a = await bookingScenario();
        const b = await bookingScenario();
        expect((await book(a.customer, { serviceId: a.service.id, startAt: mondayCairo('10:00') })).status).toBe(201);
        const clash = await book(a.customer, { serviceId: b.service.id, startAt: mondayCairo('10:15') });
        expect(clash.status).toBe(409);
        expect(clash.body.error.code).toBe('CUSTOMER_OVERLAP');
    });

    it('providers cannot book their own services; archived services cannot be booked', async () => {
        const { service, provider, customer } = await bookingScenario();
        expect((await book(provider, { serviceId: service.id, startAt: mondayCairo('10:00') })).body.error.code).toBe(
            'OWN_SERVICE',
        );
        await prisma.service.update({ where: { id: service.id }, data: { isActive: false } });
        expect((await book(customer, { serviceId: service.id, startAt: mondayCairo('10:00') })).status).toBe(404);
    });
});

describe('GET /api/v1/bookings/:id visibility (P2-5)', () => {
    it('customer and provider see it (provider also sees the phone); others get 404', async () => {
        const { service, customer, provider } = await bookingScenario();
        const id = (await book(customer, { serviceId: service.id, startAt: mondayCairo('10:00') })).body.data.id;

        expect(
            (
                await api()
                    .get(`/api/v1/bookings/${id}`)
                    .set(...bearer(customer))
            ).status,
        ).toBe(200);
        const asProvider = await api()
            .get(`/api/v1/bookings/${id}`)
            .set(...bearer(provider));
        expect(asProvider.body.data.customer.phone).toBe('+201000000002');
        expect(
            (
                await api()
                    .get(`/api/v1/bookings/${id}`)
                    .set(...bearer(await makeCustomer()))
            ).status,
        ).toBe(404);
        expect((await api().get(`/api/v1/bookings/${id}`)).status).toBe(401);
    });
});
