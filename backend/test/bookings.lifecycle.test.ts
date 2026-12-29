import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { truncateAll } from './helpers/db';
import { bearer, makeAdmin, makeCustomer } from './helpers/factories';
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
type U = Parameters<typeof bearer>[0];
const cmd = (user: U, id: string, name: string, body: object = {}) =>
    api()
        .post(`/api/v1/bookings/${id}/${name}`)
        .set(...bearer(user))
        .send(body);

async function pendingBooking(overrides: object = {}) {
    const s = await bookingScenario(overrides);
    const res = await api()
        .post('/api/v1/bookings')
        .set(...bearer(s.customer))
        .send({ serviceId: s.service.id, startAt: mondayCairo('10:00') });
    return { ...s, id: res.body.data.id as string, booking: res.body.data };
}

describe('booking lifecycle commands (P2-6)', () => {
    it('allowedActions tells each party what it can do', async () => {
        const { booking, provider, id } = await pendingBooking();
        expect(booking.allowedActions).toEqual(['cancel', 'reschedule']); // customer view
        const asProvider = await api()
            .get(`/api/v1/bookings/${id}`)
            .set(...bearer(provider));
        expect(asProvider.body.data.allowedActions).toEqual(['confirm', 'reject', 'cancel', 'reschedule']);
    });

    it('provider confirms; the customer cannot', async () => {
        const { customer, provider, id } = await pendingBooking();
        const denied = await cmd(customer, id, 'confirm');
        expect(denied.status).toBe(403);
        expect(denied.body.error.code).toBe('ACTION_NOT_ALLOWED');

        const ok = await cmd(provider, id, 'confirm');
        expect(ok.status).toBe(200);
        expect(ok.body.data.status).toBe('CONFIRMED');
        expect(ok.body.data.confirmedAt).toEqual(expect.any(String));

        const again = await cmd(provider, id, 'confirm');
        expect(again.status).toBe(409);
        expect(again.body.error).toMatchObject({
            code: 'INVALID_TRANSITION',
            details: { from: 'CONFIRMED', command: 'confirm' },
        });
    });

    it('reject needs a reason and frees the slot', async () => {
        const { provider, service, id } = await pendingBooking();
        expect((await cmd(provider, id, 'reject')).status).toBe(400); // body validation: reason required
        const res = await cmd(provider, id, 'reject', { reason: 'Clinic closed' });
        expect(res.body.data).toMatchObject({
            status: 'REJECTED',
            cancelReason: 'Clinic closed',
            cancelledById: provider.id,
        });

        const other = await makeCustomer();
        const rebook = await api()
            .post('/api/v1/bookings')
            .set(...bearer(other))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        expect(rebook.status).toBe(201);
    });

    it('cancelled bookings cannot be touched again; history records every step with its actor', async () => {
        const { customer, provider, id } = await pendingBooking({ cancellationCutoffHours: 12 }); // still inside the window
        await cmd(provider, id, 'confirm');
        await cmd(customer, id, 'cancel', { reason: 'Travelling' });
        expect((await cmd(provider, id, 'confirm')).status).toBe(409);
        expect((await cmd(provider, id, 'complete')).status).toBe(409);

        const history = await api()
            .get(`/api/v1/bookings/${id}/events`)
            .set(...bearer(customer));
        expect(history.body.data.map((e: { type: string }) => e.type)).toEqual(['CREATED', 'CONFIRMED', 'CANCELLED']);
        expect(history.body.data[1].actor).toEqual({ id: provider.id, name: 'Dr. Salma' });
        expect(history.body.data[2]).toMatchObject({
            fromStatus: 'CONFIRMED',
            toStatus: 'CANCELLED',
            reason: 'Travelling',
        });
    });

    it('providers must give a reason to cancel; admins can cancel any booking with a reason', async () => {
        const { provider, id } = await pendingBooking();
        expect((await cmd(provider, id, 'cancel')).body.error.code).toBe('REASON_REQUIRED');
        const admin = await makeAdmin();
        const res = await cmd(admin, id, 'cancel', { reason: 'Fraud check' });
        expect(res.body.data.status).toBe('CANCELLED');
    });

    it('complete and no-show only after the start; not before', async () => {
        const { provider, id } = await pendingBooking();
        await cmd(provider, id, 'confirm');
        expect((await cmd(provider, id, 'complete')).body.error.code).toBe('BOOKING_NOT_STARTED');

        freezeClock(new Date(mondayCairo('10:05')));
        const asProvider = await api()
            .get(`/api/v1/bookings/${id}`)
            .set(...bearer(provider));
        expect(asProvider.body.data.allowedActions).toEqual(['complete', 'no-show']); // cancelling is only possible before the start
        expect((await cmd(provider, id, 'no-show')).body.data.status).toBe('NO_SHOW');
    });

    it('a stranger cannot run commands (404, no existence leak)', async () => {
        const { id } = await pendingBooking();
        expect((await cmd(await makeCustomer(), id, 'cancel')).status).toBe(404);
    });
});
