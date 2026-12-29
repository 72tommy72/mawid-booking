import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { BookingStatus } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { bearer, makeBooking, makeCustomer, makeProvider, makeService } from './helpers/factories';

beforeEach(() => truncateAll());
afterAll(() => prisma.$disconnect());
const api = () => request(app);

describe('working hours (P2-3)', () => {
    it('provider replaces the weekly schedule and time zone; anyone can read it', async () => {
        const provider = await makeProvider();
        const put = await api()
            .put('/api/v1/providers/me/working-hours')
            .set(...bearer(provider))
            .send({
                timezone: 'Africa/Cairo',
                hours: [
                    { weekday: 'MONDAY', start: '14:00', end: '18:00' },
                    { weekday: 'MONDAY', start: '09:00', end: '13:00' },
                    { weekday: 'SUNDAY', start: '09:00', end: '24:00' },
                ],
            });
        expect(put.status).toBe(200);
        expect(put.body.data).toEqual({
            timezone: 'Africa/Cairo',
            hours: [
                { weekday: 'SUNDAY', start: '09:00', end: '24:00' },
                { weekday: 'MONDAY', start: '09:00', end: '13:00' },
                { weekday: 'MONDAY', start: '14:00', end: '18:00' },
            ],
        });
        const pub = await api().get(`/api/v1/providers/${provider.id}/working-hours`);
        expect(pub.body.data).toEqual(put.body.data);

        // replacing is atomic and complete
        await api()
            .put('/api/v1/providers/me/working-hours')
            .set(...bearer(provider))
            .send({ hours: [{ weekday: 'FRIDAY', start: '10:00', end: '11:00' }] });
        expect((await api().get(`/api/v1/providers/${provider.id}/working-hours`)).body.data.hours).toHaveLength(1);
    });

    it('rejects overlapping windows, inverted windows and unknown time zones with field details', async () => {
        const provider = await makeProvider();
        const send = (body: object) =>
            api()
                .put('/api/v1/providers/me/working-hours')
                .set(...bearer(provider))
                .send(body);

        const overlap = await send({
            hours: [
                { weekday: 'MONDAY', start: '09:00', end: '13:00' },
                { weekday: 'MONDAY', start: '12:00', end: '15:00' },
            ],
        });
        expect(overlap.status).toBe(400);
        expect(overlap.body.error.details[0]).toMatchObject({ path: 'hours.1', message: 'overlaps hours.0 on MONDAY' });

        expect((await send({ hours: [{ weekday: 'MONDAY', start: '13:00', end: '09:00' }] })).status).toBe(400);
        expect((await send({ hours: [{ weekday: 'MONDAY', start: '9', end: '10:00' }] })).status).toBe(400);
        expect((await send({ timezone: 'Mars/Olympus', hours: [] })).status).toBe(400);
    });

    it('only providers manage schedules', async () => {
        const customer = await makeCustomer();
        const res = await api()
            .put('/api/v1/providers/me/working-hours')
            .set(...bearer(customer))
            .send({ hours: [] });
        expect(res.status).toBe(403);
        expect((await api().get(`/api/v1/providers/${customer.id}`)).status).toBe(404); // not a provider
    });
});

describe('time off (P2-3)', () => {
    it('creates, lists and deletes time off, reporting bookings that fall inside it', async () => {
        const provider = await makeProvider();
        const customer = await makeCustomer();
        const service = await makeService(provider.id);
        const inside = await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: new Date('2030-01-01T10:00:00Z'),
        });
        await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: new Date('2030-01-01T11:00:00Z'),
            status: BookingStatus.CANCELLED,
        });

        const created = await api()
            .post('/api/v1/providers/me/time-off')
            .set(...bearer(provider))
            .send({ startAt: '2030-01-01T00:00:00Z', endAt: '2030-01-02T00:00:00Z', reason: 'Holiday' });
        expect(created.status).toBe(201);
        expect(created.body.data.overlappingBookings).toEqual([
            { id: inside.id, startAt: '2030-01-01T10:00:00.000Z', status: 'PENDING' },
        ]);

        const list = await api()
            .get('/api/v1/providers/me/time-off')
            .set(...bearer(provider));
        expect(list.body.data).toHaveLength(1);

        const other = await makeProvider();
        expect(
            (
                await api()
                    .delete(`/api/v1/providers/me/time-off/${created.body.data.id}`)
                    .set(...bearer(other))
            ).status,
        ).toBe(404);
        expect(
            (
                await api()
                    .delete(`/api/v1/providers/me/time-off/${created.body.data.id}`)
                    .set(...bearer(provider))
            ).status,
        ).toBe(204);
    });

    it('requires an explicit offset and a positive range', async () => {
        const provider = await makeProvider();
        const send = (body: object) =>
            api()
                .post('/api/v1/providers/me/time-off')
                .set(...bearer(provider))
                .send(body);
        expect((await send({ startAt: '2030-01-01T10:00:00', endAt: '2030-01-01T12:00:00' })).status).toBe(400); // no offset
        expect((await send({ startAt: '2030-01-01T12:00:00Z', endAt: '2030-01-01T10:00:00Z' })).status).toBe(400);
    });
});
