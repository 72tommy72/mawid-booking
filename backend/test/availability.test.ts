import request from 'supertest';
import app from '../src/app';
import { clock } from '../src/core/clock';
import { prisma } from '../src/core/prisma';
import { BookingStatus, Weekday } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { makeBooking, makeCustomer, makeProvider, makeService } from './helpers/factories';

const realNow = clock.now;
beforeEach(async () => {
    await truncateAll();
    clock.now = () => new Date('2030-01-06T12:00:00Z'); // Sunday noon UTC
});
afterAll(async () => {
    clock.now = realNow;
    await prisma.$disconnect();
});

async function scenario() {
    const provider = await makeProvider({ timezone: 'Africa/Cairo' });
    await prisma.workingHours.create({
        data: { providerId: provider.id, weekday: Weekday.MONDAY, startMinute: 9 * 60, endMinute: 12 * 60 },
    });
    const service = await makeService(provider.id, { durationMin: 60, bufferMin: 0 });
    return { provider, service };
}

describe('GET /api/v1/services/:id/slots (P2-4)', () => {
    it('returns local-time slots for the requested day', async () => {
        const { service } = await scenario();
        const res = await request(app).get(`/api/v1/services/${service.id}/slots?date=2030-01-07`);
        expect(res.status).toBe(200);
        expect(res.body.data.timezone).toBe('Africa/Cairo');
        expect(res.body.data.days[0].slots.map((s: { start: string }) => s.start)).toEqual([
            '09:00',
            '09:15',
            '09:30',
            '09:45',
            '10:00',
            '10:15',
            '10:30',
            '10:45',
            '11:00',
        ]);
    });

    it('excludes active bookings and time off, but not cancelled bookings', async () => {
        const { provider, service } = await scenario();
        const customer = await makeCustomer();
        // 10:00–11:00 local (08:00–09:00Z) confirmed; 09:00–10:00 cancelled
        await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: new Date('2030-01-07T08:00:00Z'),
            endAt: new Date('2030-01-07T09:00:00Z'),
            status: BookingStatus.CONFIRMED,
        });
        await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: new Date('2030-01-07T07:00:00Z'),
            endAt: new Date('2030-01-07T08:00:00Z'),
            status: BookingStatus.CANCELLED,
        });
        await prisma.timeOff.create({
            data: {
                providerId: provider.id,
                startAt: new Date('2030-01-07T09:30:00Z'),
                endAt: new Date('2030-01-07T10:00:00Z'),
            },
        });

        const res = await request(app).get(`/api/v1/services/${service.id}/slots?date=2030-01-07`);
        expect(res.body.data.days[0].slots.map((s: { start: string }) => s.start)).toEqual(['09:00']);
    });

    it('404 for archived services; 400 for bad dates', async () => {
        const { service } = await scenario();
        expect((await request(app).get(`/api/v1/services/${service.id}/slots?date=2030-13-01`)).status).toBe(400);
        await prisma.service.update({ where: { id: service.id }, data: { isActive: false } });
        expect((await request(app).get(`/api/v1/services/${service.id}/slots`)).status).toBe(404);
    });
});
