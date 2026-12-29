import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { handlers } from '../src/jobs/handlers';
import { sendReminders } from '../src/jobs/scheduled';
import { truncateAll } from './helpers/db';
import { clearEmails, sentEmails } from './helpers/email';
import { bearer, makeAdmin, makeCustomer } from './helpers/factories';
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

const api = () => request(app);
type User = { id: string; role: 'CUSTOMER' | 'PROVIDER' | 'ADMIN' };
const feed = (user: User, qs = '') =>
    api()
        .get(`/api/v1/me/notifications${qs}`)
        .set(...bearer(user));

async function bookOnce(serviceOverrides = {}) {
    const world = await bookingScenario(serviceOverrides);
    const res = await api()
        .post('/api/v1/bookings')
        .set(...bearer(world.customer))
        .send({ serviceId: world.service.id, startAt: mondayCairo('10:00') });
    expect(res.status).toBe(201);
    return { ...world, bookingId: res.body.data.id as string };
}

describe('in-app notifications (P10-6)', () => {
    it('booking events reach both parties in the app, with the same wording as the email', async () => {
        const { customer, provider, bookingId } = await bookOnce({ name: 'Cut & Style' });
        expect((await feed(provider)).body.data).toEqual([]); // written by the worker, after commit
        await drainJobs();

        const p = await feed(provider);
        expect(p.body.data).toEqual([
            expect.objectContaining({
                type: 'booking.provider.new-request',
                title: 'New booking request: Cut & Style',
                data: { bookingId },
                read: false,
                readAt: null,
            }),
        ]);
        // plain text: no markup, no HTML entities
        expect(p.body.data[0].body).toContain('requested Cut & Style on Monday 7 January 2030, 10:00');
        expect(p.body.data[0].body).not.toMatch(/<b>|&amp;/);
        expect(p.body.meta).toMatchObject({ unreadCount: 1, nextCursor: null });

        const c = await feed(customer);
        expect(c.body.data.map((n: { type: string }) => n.type)).toEqual(['booking.customer.request-received']);
        expect(sentEmails.map((e) => e.subject).sort()).toEqual(
            ['Booking request sent: Cut & Style', 'New booking request: Cut & Style'].sort(),
        );
    });

    it('a job that runs twice notifies once', async () => {
        const { provider, bookingId } = await bookOnce();
        const job = await prisma.job.findFirstOrThrow({ where: { name: 'booking.notify' } });
        const payload = job.payload as { bookingId: string; event: 'CREATED'; eventId: string };
        expect(payload.bookingId).toBe(bookingId);
        await handlers['booking.notify'](payload);
        await handlers['booking.notify'](payload); // at-least-once delivery
        expect(await prisma.notification.count({ where: { userId: provider.id } })).toBe(1);

        // payloads written before eventId existed are deduplicated too
        const legacy = { bookingId, event: payload.event };
        await handlers['booking.notify'](legacy);
        await handlers['booking.notify'](legacy);
        expect(await prisma.notification.count({ where: { userId: provider.id } })).toBe(1);
    });

    it('the feed is newest first, filterable to unread, and keyset-paginated', async () => {
        const { customer, provider, bookingId } = await bookOnce();
        await api()
            .post(`/api/v1/bookings/${bookingId}/confirm`)
            .set(...bearer(provider));
        await api()
            .post(`/api/v1/bookings/${bookingId}/reschedule`)
            .set(...bearer(provider))
            .send({ startAt: mondayCairo('11:00') });
        await drainJobs();

        const all = await feed(customer);
        expect(all.body.data.map((n: { type: string }) => n.type)).toEqual([
            'booking.party.rescheduled',
            'booking.customer.confirmed',
            'booking.customer.request-received',
        ]);

        const first = await feed(customer, '?limit=2');
        expect(first.body.data).toHaveLength(2);
        const second = await feed(customer, `?limit=2&cursor=${first.body.meta.nextCursor as string}`);
        expect(second.body.data.map((n: { type: string }) => n.type)).toEqual(['booking.customer.request-received']);
        expect(second.body.meta.nextCursor).toBeNull();

        await api()
            .post(`/api/v1/me/notifications/${all.body.data[0].id as string}/read`)
            .set(...bearer(customer));
        const unread = await feed(customer, '?unreadOnly=true');
        expect(unread.body.data).toHaveLength(2);
        expect(unread.body.meta.unreadCount).toBe(2);
    });

    it('marking read is idempotent and private; read-all clears the badge', async () => {
        const { customer, provider } = await bookOnce();
        await drainJobs();
        const [n] = (await feed(customer)).body.data as { id: string }[];

        const first = await api()
            .post(`/api/v1/me/notifications/${n.id}/read`)
            .set(...bearer(customer));
        expect(first.body.data.read).toBe(true);
        const again = await api()
            .post(`/api/v1/me/notifications/${n.id}/read`)
            .set(...bearer(customer));
        expect(again.body.data.readAt).toBe(first.body.data.readAt);

        const notMine = await api()
            .post(`/api/v1/me/notifications/${n.id}/read`)
            .set(...bearer(provider));
        expect(notMine.status).toBe(404);

        const badge = await api()
            .get('/api/v1/me/notifications/unread-count')
            .set(...bearer(provider));
        expect(badge.body.data).toEqual({ count: 1 });
        const cleared = await api()
            .post('/api/v1/me/notifications/read-all')
            .set(...bearer(provider));
        expect(cleared.body.data).toEqual({ updated: 1 });
        expect(
            (
                await api()
                    .get('/api/v1/me/notifications/unread-count')
                    .set(...bearer(provider))
            ).body.data,
        ).toEqual({ count: 0 });
    });

    it('reminders appear in the app once per start time', async () => {
        const { customer, bookingId } = await bookOnce({ autoConfirm: true });
        await drainJobs();
        await prisma.notification.deleteMany();
        freezeClock(new Date(mondayCairo('08:00')));
        await sendReminders();
        await sendReminders();
        const reminders = await prisma.notification.findMany({
            where: { userId: customer.id, type: 'booking.customer.reminder' },
        });
        expect(reminders).toHaveLength(1);
        expect(reminders[0].data).toEqual({ bookingId });
    });

    it('provider application decisions are notified in the app', async () => {
        const admin = await makeAdmin();
        const customer = await makeCustomer();
        const applied = await api()
            .post('/api/v1/me/provider-application')
            .set(...bearer(customer))
            .send({ businessName: 'Studio' });
        await api()
            .post(`/api/v1/admin/provider-applications/${applied.body.data.id as string}/approve`)
            .set(...bearer(admin))
            .send({});
        const res = await feed(customer);
        expect(res.body.data).toEqual([
            expect.objectContaining({
                type: 'provider_application.approved',
                title: 'You can now offer services',
                data: { applicationId: applied.body.data.id },
            }),
        ]);
    });

    it('requires sign-in', async () => {
        expect((await api().get('/api/v1/me/notifications')).status).toBe(401);
    });
});
