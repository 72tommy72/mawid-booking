/** P7-2 — booking lifecycle emails, delivered through the outbox after commit. */
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { withTransaction } from '../src/core/tx';
import { runCommand } from '../src/modules/bookings/bookings.service';
import { truncateAll } from './helpers/db';
import { clearEmails, sentEmails } from './helpers/email';
import { bearer, makeAdmin } from './helpers/factories';
import { drainJobs } from './helpers/jobs';
import { bookingScenario, freezeClock, mondayCairo, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    clearEmails();
    freezeClock();
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

const mail = () => sentEmails.map((e) => `${e.to} | ${e.subject}`).sort();

async function book(overrides = {}) {
    const s = await bookingScenario(overrides);
    const res = await request(app)
        .post('/api/v1/bookings')
        .set(...bearer(s.customer))
        .send({ serviceId: s.service.id, startAt: mondayCairo('10:00') });
    return { ...s, id: res.body.data.id as string };
}

describe('booking notifications (P7-2)', () => {
    it('nothing is sent inside the request; the worker sends after commit', async () => {
        const { provider, customer } = await book();
        expect(sentEmails).toHaveLength(0);
        await drainJobs();
        expect(mail()).toEqual(
            [
                `${customer.email} | Booking request sent: Consultation`,
                `${provider.email} | New booking request: Consultation`,
            ].sort(),
        );
        const text = sentEmails.find((e) => e.to === provider.email)?.text ?? '';
        expect(text).toContain('Monday 7 January 2030, 10:00 (Africa/Cairo)'); // provider time zone
    });

    it('auto-confirmed bookings tell the customer it is confirmed', async () => {
        const { customer } = await book({ autoConfirm: true });
        await drainJobs();
        expect(mail()).toContain(`${customer.email} | Booking confirmed: Consultation`);
    });

    it('each transition notifies the right party', async () => {
        const { provider, customer, id } = await book({ cancellationCutoffHours: 0 });
        await drainJobs();
        clearEmails();

        await request(app)
            .post(`/api/v1/bookings/${id}/confirm`)
            .set(...bearer(provider));
        await drainJobs();
        expect(mail()).toEqual([`${customer.email} | Booking confirmed: Consultation`]);
        clearEmails();

        await request(app)
            .post(`/api/v1/bookings/${id}/cancel`)
            .set(...bearer(customer))
            .send({ reason: 'Travelling' });
        await drainJobs();
        expect(mail()).toEqual([`${provider.email} | Booking cancelled by Mona`]);
        expect(sentEmails[0]?.text).toContain('Reason: Travelling');
    });

    it('provider rejection and admin cancellation', async () => {
        const a = await book();
        await drainJobs();
        clearEmails();
        await request(app)
            .post(`/api/v1/bookings/${a.id}/reject`)
            .set(...bearer(a.provider))
            .send({ reason: 'Fully booked' });
        await drainJobs();
        expect(mail()).toEqual([`${a.customer.email} | Booking request declined: Consultation`]);

        const b = await book();
        await drainJobs();
        clearEmails();
        await request(app)
            .post(`/api/v1/bookings/${b.id}/cancel`)
            .set(...bearer(await makeAdmin()))
            .send({ reason: 'Policy' });
        await drainJobs();
        expect(mail()).toEqual(
            [
                `${b.customer.email} | Booking cancelled: Consultation`,
                `${b.provider.email} | Booking cancelled: Consultation`,
            ].sort(),
        );
    });

    it('a rolled-back transition sends nothing', async () => {
        const { provider, id } = await book();
        await drainJobs();
        clearEmails();
        await expect(
            withTransaction(async (tx) => {
                await runCommand(provider, id, 'confirm', undefined, tx);
                throw new Error('later step failed');
            }),
        ).rejects.toThrow();
        await drainJobs();
        expect(sentEmails).toHaveLength(0);
    });

    it('user-provided text is HTML-escaped in emails', async () => {
        const s = await bookingScenario({ name: '<script>x</script>' });
        await request(app)
            .post('/api/v1/bookings')
            .set(...bearer(s.customer))
            .send({ serviceId: s.service.id, startAt: mondayCairo('10:00'), notes: '<b>hi</b>' });
        await drainJobs();
        for (const e of sentEmails) {
            expect(e.html).not.toContain('<script>');
            expect(e.html).not.toContain('<b>hi</b>');
        }
    });
});
