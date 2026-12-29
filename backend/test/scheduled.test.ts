/** P7-3 — reminders, auto-completion and expiry run by the worker. */
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { BookingStatus } from '../src/generated/prisma/client';
import { cleanup, completeFinishedBookings, expireStalePending, sendReminders } from '../src/jobs/scheduled';
import { truncateAll } from './helpers/db';
import { clearEmails, sentEmails } from './helpers/email';
import { bearer, makeCustomer } from './helpers/factories';
import { drainJobs } from './helpers/jobs';
import { bookingScenario, freezeClock, mondayCairo, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    clearEmails();
    freezeClock(); // Sunday 2030-01-06 12:00Z; booking Monday 08:00Z (10:00 Cairo) = 20 h ahead
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

async function book(status: 'PENDING' | 'CONFIRMED' = 'CONFIRMED') {
    const s = await bookingScenario({ autoConfirm: status === 'CONFIRMED' });
    const res = await request(app)
        .post('/api/v1/bookings')
        .set(...bearer(s.customer))
        .send({ serviceId: s.service.id, startAt: mondayCairo('10:00') });
    await drainJobs();
    clearEmails();
    return { ...s, id: res.body.data.id as string };
}

describe('reminders (P7-3)', () => {
    it('are sent once for confirmed bookings inside the lead window, even when two workers race', async () => {
        const { customer } = await book('CONFIRMED');
        const [a, b] = await Promise.all([sendReminders(), sendReminders()]);
        expect(a + b).toBe(1);
        expect(await sendReminders()).toBe(0);
        await drainJobs();
        expect(sentEmails.map((e) => [e.to, e.subject])).toEqual([
            [customer.email, expect.stringMatching(/^Reminder: Consultation/)],
        ]);
    });

    it('not for pending bookings, nor for bookings outside the window', async () => {
        await book('PENDING');
        expect(await sendReminders()).toBe(0);
        await truncateAll();
        await book('CONFIRMED');
        expect(await sendReminders(new Date('2030-01-05T12:00:00Z'))).toBe(0); // 44 h before: too early
    });
});

describe('automatic transitions (P7-3)', () => {
    it('confirmed bookings complete after they end, with a system event and a review prompt', async () => {
        const { id, customer } = await book('CONFIRMED');
        expect(await completeFinishedBookings()).toBe(0); // not over yet
        freezeClock(new Date(mondayCairo('10:31')));
        expect(await completeFinishedBookings()).toBe(1);
        const booking = await prisma.booking.findUniqueOrThrow({
            where: { id },
            include: { events: { orderBy: { createdAt: 'asc' } } },
        });
        expect(booking.status).toBe(BookingStatus.COMPLETED);
        expect(booking.events.at(-1)).toMatchObject({ type: 'COMPLETED', actorId: null });
        await drainJobs();
        expect(sentEmails.map((e) => [e.to, e.subject])).toEqual([[customer.email, 'How was Consultation?']]);
    });

    it('pending bookings expire once their start passed, which frees the time', async () => {
        const { id, service } = await book('PENDING');
        freezeClock(new Date(mondayCairo('10:00')));
        expect(await expireStalePending()).toBe(1);
        expect((await prisma.booking.findUniqueOrThrow({ where: { id } })).status).toBe(BookingStatus.EXPIRED);
        await drainJobs();
        expect(sentEmails[0]?.subject).toBe('Booking request expired: Consultation');

        // the expired booking no longer blocks the time (constraint predicate)
        await prisma.booking.create({
            data: {
                customerId: (await makeCustomer()).id,
                providerId: service.providerId,
                serviceId: service.id,
                priceAmount: 1,
                currency: 'EGP',
                startAt: new Date(mondayCairo('10:00')),
                endAt: new Date(mondayCairo('10:30')),
                blockedUntil: new Date(mondayCairo('10:30')),
            },
        });
    });
});

describe('cleanup (P7-4)', () => {
    it('deletes only records that are old and no longer usable', async () => {
        const { customer } = await bookingScenario();
        const now = new Date('2030-02-01T00:00:00Z');
        const day = 86_400_000;
        const ago = (d: number) => new Date(now.getTime() - d * day);
        const token = (hash: string, data: object) =>
            prisma.refreshToken.create({
                data: { userId: customer.id, tokenHash: hash, familyId: 'f', expiresAt: now, ...data },
            });
        await token('expired-long-ago', { expiresAt: ago(10) });
        await token('revoked-long-ago', { revokedAt: ago(10), expiresAt: ago(-20) });
        await token('revoked-recently', { revokedAt: ago(2), expiresAt: ago(-20) });
        await token('active', { expiresAt: ago(-20) });
        await prisma.oneTimeToken.create({
            data: {
                userId: customer.id,
                purpose: 'PASSWORD_RESET',
                tokenHash: 'used',
                expiresAt: ago(9),
                usedAt: ago(9),
            },
        });
        await prisma.job.create({ data: { name: 'email.send', payload: {}, status: 'DONE', completedAt: ago(8) } });
        await prisma.job.create({ data: { name: 'email.send', payload: {}, status: 'DONE', completedAt: ago(1) } });
        await prisma.job.create({ data: { name: 'email.send', payload: {}, status: 'FAILED', createdAt: ago(10) } });

        expect(await cleanup(now)).toBe(4);
        expect(
            (await prisma.refreshToken.findMany({ select: { tokenHash: true } })).map((t) => t.tokenHash).sort(),
        ).toEqual(['active', 'revoked-recently']);
        expect(await prisma.oneTimeToken.count()).toBe(0);
        expect(await prisma.job.count()).toBe(2); // recent DONE + FAILED kept for 30 days
    });
});
