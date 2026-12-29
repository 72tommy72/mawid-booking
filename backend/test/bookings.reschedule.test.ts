import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { truncateAll } from './helpers/db';
import { clearEmails, sentEmails } from './helpers/email';
import { bearer, makeCustomer } from './helpers/factories';
import { drainJobs } from './helpers/jobs';
import { bookingScenario, freezeClock, mondayCairo, NOW, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    clearEmails();
    freezeClock();
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

type User = { id: string; role: 'CUSTOMER' | 'PROVIDER' | 'ADMIN' };

async function book(customer: User, serviceId: string, at: string) {
    const res = await request(app)
        .post('/api/v1/bookings')
        .set(...bearer(customer))
        .send({ serviceId, startAt: mondayCairo(at) });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; status: string };
}

const move = (user: User, id: string, at: string, reason?: string) =>
    request(app)
        .post(`/api/v1/bookings/${id}/reschedule`)
        .set(...bearer(user))
        .send({ startAt: mondayCairo(at), ...(reason ? { reason } : {}) });

describe('rescheduling (P10-2)', () => {
    it('moves a pending booking, records the change and notifies both parties', async () => {
        const { service, customer, provider } = await bookingScenario();
        const b = await book(customer, service.id, '10:00');
        await drainJobs();
        clearEmails();

        const res = await move(customer, b.id, '14:00', 'running late that day');
        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({
            id: b.id,
            status: 'PENDING',
            startAt: mondayCairo('14:00'),
            endAt: mondayCairo('14:30'),
        });

        const event = await prisma.bookingEvent.findFirstOrThrow({ where: { bookingId: b.id, type: 'RESCHEDULED' } });
        expect(event).toMatchObject({
            fromStatus: 'PENDING',
            toStatus: 'PENDING',
            actorId: customer.id,
            reason: 'running late that day',
            metadata: {
                from: { startAt: mondayCairo('10:00'), endAt: mondayCairo('10:30') },
                to: { startAt: mondayCairo('14:00'), endAt: mondayCairo('14:30') },
            },
        });

        // the history shows what moved
        const history = await request(app)
            .get(`/api/v1/bookings/${b.id}/events`)
            .set(...bearer(customer));
        expect(history.body.data.at(-1)).toMatchObject({
            type: 'RESCHEDULED',
            reason: 'running late that day',
            metadata: { from: { startAt: mondayCairo('10:00') }, to: { startAt: mondayCairo('14:00') } },
        });

        await drainJobs();
        expect(sentEmails.map((e) => e.to).sort()).toEqual([customer.email, provider.email].sort());
        expect(sentEmails[0].subject).toBe('Booking moved: Consultation');
        expect(sentEmails[0].text).toContain('14:00');
        expect(sentEmails[0].text).toContain('running late that day');
    });

    it('a customer moving a confirmed booking of a manually confirmed service sends it back for confirmation', async () => {
        const { service, customer, provider } = await bookingScenario({ cancellationCutoffHours: 2 });
        const b = await book(customer, service.id, '10:00');
        await request(app)
            .post(`/api/v1/bookings/${b.id}/confirm`)
            .set(...bearer(provider));
        await prisma.booking.update({ where: { id: b.id }, data: { reminderSentAt: NOW } });

        const res = await move(customer, b.id, '11:00');
        expect(res.body.data).toMatchObject({ status: 'PENDING', confirmedAt: null });
        const row = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
        expect(row.reminderSentAt).toBeNull(); // the reminder is due again for the new time

        const asProvider = await request(app)
            .get(`/api/v1/bookings/${b.id}`)
            .set(...bearer(provider));
        expect(asProvider.body.data.allowedActions).toContain('confirm');

        await drainJobs();
        const moved = sentEmails.filter((e) => e.subject.startsWith('Booking moved'));
        expect(moved).toHaveLength(2);
        for (const e of moved) expect(e.text).toContain('waiting for the provider to confirm');
    });

    it('stays confirmed when the service confirms automatically, or when the provider moves it', async () => {
        const auto = await bookingScenario({ autoConfirm: true, cancellationCutoffHours: 2 });
        const b1 = await book(auto.customer, auto.service.id, '10:00');
        expect(b1.status).toBe('CONFIRMED');
        expect((await move(auto.customer, b1.id, '11:00')).body.data.status).toBe('CONFIRMED');

        const manual = await bookingScenario();
        const b2 = await book(manual.customer, manual.service.id, '10:00');
        await request(app)
            .post(`/api/v1/bookings/${b2.id}/confirm`)
            .set(...bearer(manual.provider));
        // past the customer's cutoff (24 h), the provider can still move it
        const byProvider = await move(manual.provider, b2.id, '15:00', 'doctor in surgery');
        expect(byProvider.status).toBe(200);
        expect(byProvider.body.data.status).toBe('CONFIRMED');
    });

    it('may overlap its own old time (the booking does not conflict with itself)', async () => {
        const { service, customer } = await bookingScenario();
        const b = await book(customer, service.id, '10:00');
        const res = await move(customer, b.id, '10:15');
        expect(res.status).toBe(200);
        expect(res.body.data.startAt).toBe(mondayCairo('10:15'));
    });

    it('checks the new time like a new booking', async () => {
        const { service, customer } = await bookingScenario();
        const other = await makeCustomer();
        const mine = await book(customer, service.id, '10:00');
        await book(other, service.id, '12:00');

        const taken = await move(customer, mine.id, '12:00');
        expect(taken.status).toBe(409);
        expect(taken.body.error.code).toBe('SLOT_TAKEN');

        const outside = await move(customer, mine.id, '20:00');
        expect(outside.status).toBe(422);
        expect(outside.body.error.code).toBe('OUTSIDE_WORKING_HOURS');

        const same = await move(customer, mine.id, '10:00');
        expect(same.status).toBe(422);
        expect(same.body.error.code).toBe('SAME_TIME');

        expect((await prisma.booking.findUniqueOrThrow({ where: { id: mine.id } })).startAt.toISOString()).toBe(
            mondayCairo('10:00'),
        );
    });

    it('respects the customer cutoff for confirmed bookings', async () => {
        const { service, customer, provider } = await bookingScenario(); // 24 h cutoff, now is 20 h before
        const b = await book(customer, service.id, '10:00');
        await request(app)
            .post(`/api/v1/bookings/${b.id}/confirm`)
            .set(...bearer(provider));
        const res = await move(customer, b.id, '11:00');
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe('RESCHEDULE_WINDOW_PASSED');
        const view = await request(app)
            .get(`/api/v1/bookings/${b.id}`)
            .set(...bearer(customer));
        expect(view.body.data.allowedActions).not.toContain('reschedule');
    });

    it('only active, future bookings of the caller can be moved', async () => {
        const { service, customer } = await bookingScenario();
        const b = await book(customer, service.id, '10:00');

        expect((await move(await makeCustomer(), b.id, '11:00')).status).toBe(404);

        const view = await request(app)
            .get(`/api/v1/bookings/${b.id}`)
            .set(...bearer(customer));
        expect(view.body.data.allowedActions).toEqual(expect.arrayContaining(['cancel', 'reschedule']));

        await request(app)
            .post(`/api/v1/bookings/${b.id}/cancel`)
            .set(...bearer(customer))
            .send({});
        const cancelled = await move(customer, b.id, '11:00');
        expect(cancelled.status).toBe(409);
        expect(cancelled.body.error.code).toBe('INVALID_TRANSITION');
    });

    it('cannot move a booking that has started', async () => {
        const { service, customer } = await bookingScenario();
        const b = await book(customer, service.id, '10:00');
        freezeClock(new Date(mondayCairo('10:05')));
        const res = await move(customer, b.id, '15:00');
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe('BOOKING_STARTED');
    });

    it('two bookings racing into the same free time: exactly one wins', async () => {
        const { service, customer } = await bookingScenario();
        const other = await makeCustomer();
        const a = await book(customer, service.id, '10:00');
        const b = await book(other, service.id, '11:00');
        const results = await Promise.all([move(customer, a.id, '15:00'), move(other, b.id, '15:00')]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(
            await prisma.booking.count({ where: { startAt: new Date(mondayCairo('15:00')), status: 'PENDING' } }),
        ).toBe(1);
    });
});

describe('slots for rescheduling', () => {
    const slotStarts = (res: request.Response) =>
        (res.body.data.days as { slots: { start: string }[] }[]).flatMap((d) => d.slots.map((s) => s.start));

    it("excludes the booking's own time so nearby times are offered", async () => {
        const { service, customer } = await bookingScenario();
        const b = await book(customer, service.id, '10:00');
        const url = `/api/v1/services/${service.id}/slots?date=2030-01-07`;

        const plain = slotStarts(await request(app).get(url));
        expect(plain).not.toContain('10:15');

        const forMove = await request(app)
            .get(`${url}&forBooking=${b.id}`)
            .set(...bearer(customer));
        expect(forMove.status).toBe(200);
        expect(slotStarts(forMove)).toContain('10:15');
        expect(forMove.headers['cache-control']).toBe('private, no-store');
    });

    it('requires sign-in and a booking of this service that the caller can see', async () => {
        const { service, customer } = await bookingScenario();
        const b = await book(customer, service.id, '10:00');
        const url = `/api/v1/services/${service.id}/slots?forBooking=${b.id}`;

        expect((await request(app).get(url)).status).toBe(401);
        expect(
            (
                await request(app)
                    .get(url)
                    .set(...bearer(await makeCustomer()))
            ).status,
        ).toBe(404);

        const second = await bookingScenario();
        const wrong = await request(app)
            .get(`/api/v1/services/${second.service.id}/slots?forBooking=${b.id}`)
            .set(...bearer(customer));
        expect(wrong.status).toBe(422);
        expect(wrong.body.error.code).toBe('WRONG_SERVICE');
    });
});
