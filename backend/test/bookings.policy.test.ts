import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { truncateAll } from './helpers/db';
import { bearer } from './helpers/factories';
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

async function confirmedBooking(cutoffHours: number) {
    const s = await bookingScenario({ cancellationCutoffHours: cutoffHours, autoConfirm: true });
    const res = await api()
        .post('/api/v1/bookings')
        .set(...bearer(s.customer))
        .send({ serviceId: s.service.id, startAt: mondayCairo('10:00') });
    return { ...s, id: res.body.data.id as string, booking: res.body.data };
}
const cancel = (user: Parameters<typeof bearer>[0], id: string, body = {}) =>
    api()
        .post(`/api/v1/bookings/${id}/cancel`)
        .set(...bearer(user))
        .send(body);

describe('cancellation policy (P2-7)', () => {
    it('customer may cancel a confirmed booking until the cutoff (edge: 1 minute before / after)', async () => {
        const { booking } = await confirmedBooking(24);
        expect(booking.customerCancellationDeadline).toBe('2030-01-06T08:00:00.000Z'); // start 08:00Z − 24 h

        freezeClock(new Date('2030-01-06T07:59:00Z'));
        const a = await confirmedBooking(24);
        expect((await cancel(a.customer, a.id)).status).toBe(200);
    });

    it('after the cutoff the customer gets 422 and the action disappears; the provider can still cancel', async () => {
        const { customer, provider, id } = await confirmedBooking(24);
        freezeClock(new Date('2030-01-06T08:01:00Z'));
        const res = await cancel(customer, id);
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe('CANCELLATION_WINDOW_PASSED');
        expect(
            (
                await api()
                    .get(`/api/v1/bookings/${id}`)
                    .set(...bearer(customer))
            ).body.data.allowedActions,
        ).toEqual([]);
        expect((await cancel(provider, id, { reason: 'Emergency' })).body.data.status).toBe('CANCELLED');
    });

    it('a pending booking can be cancelled by the customer until it starts, whatever the cutoff', async () => {
        const s = await bookingScenario({ cancellationCutoffHours: 48 });
        const id = (
            await api()
                .post('/api/v1/bookings')
                .set(...bearer(s.customer))
                .send({ serviceId: s.service.id, startAt: mondayCairo('10:00') })
        ).body.data.id;
        freezeClock(new Date(mondayCairo('09:50')));
        expect((await cancel(s.customer, id)).body.data.status).toBe('CANCELLED');
    });

    it('cutoff of 0 hours lets customers cancel until the start', async () => {
        const { customer, id } = await confirmedBooking(0);
        freezeClock(new Date(mondayCairo('09:59')));
        expect((await cancel(customer, id)).status).toBe(200);
    });
});
