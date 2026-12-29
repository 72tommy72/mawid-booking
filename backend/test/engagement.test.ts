import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { BookingStatus, Locale, Weekday, type User } from '../src/generated/prisma/client';
import { foldLine, icsText } from '../src/modules/calendar/calendar.service';
import { notifyWaitlist } from '../src/modules/waitlist/waitlist.service';
import { truncateAll } from './helpers/db';
import { clearEmails, sentEmails } from './helpers/email';
import { bearer, makeAdmin, makeBooking, makeCustomer, makeProvider, makeService } from './helpers/factories';
import { drainJobs } from './helpers/jobs';
import { freezeClock, mondayCairo, restoreClock } from './helpers/scenario';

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
const notificationsOf = (user: User) => prisma.notification.findMany({ where: { userId: user.id } });

async function reviewed(opts: { comment?: string; rating?: number } = {}) {
    const provider = await makeProvider({ name: 'Dr. Salma' }, { businessName: 'Salma Clinic' });
    const service = await makeService(provider.id, { name: 'Consultation' });
    const customer = await makeCustomer({ name: 'Mona' });
    const booking = await makeBooking({
        customerId: customer.id,
        providerId: provider.id,
        serviceId: service.id,
        startAt: new Date('2029-12-01T10:00:00Z'),
        status: BookingStatus.COMPLETED,
    });
    const res = await api()
        .post(`/api/v1/bookings/${booking.id}/review`)
        .set(...bearer(customer))
        .send({ rating: opts.rating ?? 4, comment: opts.comment ?? 'Kind and on time' });
    expect(res.status).toBe(201);
    return { provider, service, customer, review: res.body.data as { id: string } };
}

const rating = async (serviceId: string) =>
    (
        await api()
            .get(`/api/v1/services/${serviceId}`)
            .set(...bearer(await makeAdmin()))
    ).body.data.rating as { average: number | null; count: number };

describe('favorite providers', () => {
    it('adds idempotently, lists newest first, hints on the profile, removes idempotently', async () => {
        const customer = await makeCustomer();
        const salma = await makeProvider({ name: 'Salma' }, { businessName: 'Salma Clinic' });
        const omar = await makeProvider({ name: 'Omar' });
        await makeService(salma.id);
        const put = (p: User) =>
            api()
                .put(`/api/v1/me/favorites/providers/${p.id}`)
                .set(...bearer(customer));

        expect((await put(salma)).status).toBe(204);
        expect((await put(salma)).status).toBe(204); // idempotent
        freezeClock(new Date('2030-01-06T12:05:00Z'));
        expect((await put(omar)).status).toBe(204);

        const list = await api()
            .get('/api/v1/me/favorites')
            .set(...bearer(customer));
        expect(list.status).toBe(200);
        expect(list.body.meta.total).toBe(2);
        expect(list.body.data.map((p: { id: string }) => p.id)).toEqual([omar.id, salma.id]);
        expect(list.body.data[1]).toMatchObject({
            businessName: 'Salma Clinic',
            servicesCount: 1,
            favoritedAt: '2030-01-06T12:00:00.000Z',
        });

        const profile = await api()
            .get(`/api/v1/providers/${salma.id}`)
            .set(...bearer(customer));
        expect(profile.body.data.isFavorite).toBe(true);
        expect(profile.headers['cache-control']).toBe('private, no-store');
        const anonymous = await api().get(`/api/v1/providers/${salma.id}`);
        expect(anonymous.body.data.isFavorite).toBeUndefined();

        // a deactivated provider drops out of the list
        await prisma.user.update({ where: { id: omar.id }, data: { isActive: false } });
        const after = await api()
            .get('/api/v1/me/favorites')
            .set(...bearer(customer));
        expect(after.body.data.map((p: { id: string }) => p.id)).toEqual([salma.id]);

        const del = () =>
            api()
                .delete(`/api/v1/me/favorites/providers/${salma.id}`)
                .set(...bearer(customer));
        expect((await del()).status).toBe(204);
        expect((await del()).status).toBe(204);
        const other = await api()
            .get(`/api/v1/providers/${salma.id}`)
            .set(...bearer(customer));
        expect(other.body.data.isFavorite).toBe(false);
    });

    it('refuses unknown providers, customers and yourself', async () => {
        const customer = await makeCustomer();
        const provider = await makeProvider();
        const notProvider = await api()
            .put(`/api/v1/me/favorites/providers/${customer.id}`)
            .set(...bearer(provider));
        expect(notProvider.status).toBe(404);
        const self = await api()
            .put(`/api/v1/me/favorites/providers/${provider.id}`)
            .set(...bearer(provider));
        expect(self.status).toBe(422);
        expect(self.body.error.code).toBe('FAVORITE_SELF');
        expect((await api().get('/api/v1/me/favorites')).status).toBe(401);
    });
});

describe('provider replies to reviews', () => {
    it('the provider replies; the reviewer is told once; the reply shows on the review', async () => {
        const { provider, service, customer, review } = await reviewed();
        const reply = await api()
            .put(`/api/v1/reviews/${review.id}/reply`)
            .set(...bearer(provider))
            .send({ text: 'Thank you, Mona!' });
        expect(reply.status).toBe(200);
        expect(reply.body.data.reply).toEqual({ text: 'Thank you, Mona!', repliedAt: '2030-01-06T12:00:00.000Z' });

        const list = await api().get(`/api/v1/services/${service.id}/reviews`);
        expect(list.body.data[0].reply.text).toBe('Thank you, Mona!');

        const edit = await api()
            .put(`/api/v1/reviews/${review.id}/reply`)
            .set(...bearer(provider))
            .send({ text: 'Thank you, Mona — see you soon!' });
        expect(edit.status).toBe(200);

        const notices = await notificationsOf(customer);
        expect(notices).toHaveLength(1);
        expect(notices[0]).toMatchObject({ type: 'review.replied', title: 'Salma Clinic replied to your review' });
        await drainJobs();
        const email = sentEmails.find((e) => e.to === customer.email);
        expect(email?.subject).toBe('Salma Clinic replied to your review');
        expect(email?.text).toContain('Thank you, Mona!');

        const del = await api()
            .delete(`/api/v1/reviews/${review.id}/reply`)
            .set(...bearer(provider));
        expect(del.status).toBe(204);
        const cleared = await api().get(`/api/v1/services/${service.id}/reviews`);
        expect(cleared.body.data[0].reply).toBeNull();
    });

    it('in Arabic for an Arabic-speaking reviewer', async () => {
        const { provider, customer, review } = await reviewed();
        await prisma.user.update({ where: { id: customer.id }, data: { locale: Locale.ar } });
        await api()
            .put(`/api/v1/reviews/${review.id}/reply`)
            .set(...bearer(provider))
            .send({ text: 'شكرًا' });
        const [notice] = await notificationsOf(customer);
        expect(notice.title).toBe('ردّ Salma Clinic على تقييمك');
    });

    it('only the provider of the service replies; an admin may remove a reply', async () => {
        const { provider, customer, review } = await reviewed();
        const other = await makeProvider();
        const admin = await makeAdmin();
        for (const user of [other, customer, admin]) {
            const res = await api()
                .put(`/api/v1/reviews/${review.id}/reply`)
                .set(...bearer(user))
                .send({ text: 'Hi' });
            expect(res.status).toBe(403);
            expect(res.body.error.code).toBe('NOT_SERVICE_PROVIDER');
        }
        await api()
            .put(`/api/v1/reviews/${review.id}/reply`)
            .set(...bearer(provider))
            .send({ text: 'Thanks' });
        expect(
            (
                await api()
                    .delete(`/api/v1/reviews/${review.id}/reply`)
                    .set(...bearer(other))
            ).status,
        ).toBe(403);
        expect(
            (
                await api()
                    .delete(`/api/v1/reviews/${review.id}/reply`)
                    .set(...bearer(admin))
            ).status,
        ).toBe(204);
        const missing = await api()
            .put('/api/v1/reviews/00000000-0000-4000-8000-000000000000/reply')
            .set(...bearer(provider))
            .send({ text: 'Hi' });
        expect(missing.status).toBe(404);
        const empty = await api()
            .put(`/api/v1/reviews/${review.id}/reply`)
            .set(...bearer(provider))
            .send({ text: '   ' });
        expect(empty.status).toBe(400);
    });
});

describe('reports and moderation', () => {
    it('hiding a reported review settles every report on it and fixes the rating', async () => {
        const { provider, service, customer, review } = await reviewed({ rating: 1, comment: 'Spam spam' });
        const r1 = await makeCustomer({ name: 'Reporter one' });
        const r2 = await makeCustomer({ name: 'Reporter two' });
        const admin = await makeAdmin();
        const report = (user: User, body: object) =>
            api()
                .post('/api/v1/reports')
                .set(...bearer(user))
                .send(body);

        const first = await report(r1, {
            targetType: 'REVIEW',
            targetId: review.id,
            reason: 'SPAM',
            details: 'Copy-pasted',
        });
        expect(first.status).toBe(201);
        expect(first.body.data).toMatchObject({ status: 'OPEN', reason: 'SPAM', targetType: 'REVIEW' });
        expect((await report(r1, { targetType: 'REVIEW', targetId: review.id, reason: 'FAKE' })).status).toBe(409);
        freezeClock(new Date('2030-01-06T12:01:00Z')); // the queue is oldest first
        expect((await report(r2, { targetType: 'REVIEW', targetId: review.id, reason: 'FAKE' })).status).toBe(201);
        const own = await report(customer, { targetType: 'REVIEW', targetId: review.id, reason: 'OTHER' });
        expect(own.body.error.code).toBe('REPORT_OWN_CONTENT');
        const unknown = await report(r1, {
            targetType: 'SERVICE',
            targetId: '00000000-0000-4000-8000-000000000000',
            reason: 'SPAM',
        });
        expect(unknown.status).toBe(404);
        const mine = await api()
            .get('/api/v1/me/reports')
            .set(...bearer(r1));
        expect(mine.body.data).toHaveLength(1);

        const queue = await api()
            .get('/api/v1/admin/reports')
            .set(...bearer(admin));
        expect(queue.status).toBe(200);
        expect(queue.body.meta.total).toBe(2);
        expect(queue.body.data[0]).toMatchObject({
            id: first.body.data.id,
            reporter: { id: r1.id, name: 'Reporter one' },
            openReportsOnTarget: 2,
            target: { exists: true, title: 'Consultation', text: 'Spam spam', rating: 1, authorId: customer.id },
        });
        expect(await rating(service.id)).toEqual({ average: 1, count: 1 });

        const wrong = await api()
            .post(`/api/v1/admin/reports/${first.body.data.id}/resolve`)
            .set(...bearer(admin))
            .send({ action: 'suspend' });
        expect(wrong.body.error.code).toBe('ACTION_NOT_APPLICABLE');
        const hide = await api()
            .post(`/api/v1/admin/reports/${first.body.data.id}/resolve`)
            .set(...bearer(admin))
            .send({ action: 'hide', resolution: 'Spam' });
        expect(hide.status).toBe(200);
        expect(hide.body.data).toMatchObject({ status: 'ACTIONED', resolution: 'Spam', target: { hidden: true } });

        // out of the public list and the rating
        const list = await api().get(`/api/v1/services/${service.id}/reviews`);
        expect(list.body.data).toHaveLength(0);
        expect(list.body.meta.distribution['1']).toBe(0);
        expect(await rating(service.id)).toEqual({ average: null, count: 0 });
        // the second report was settled too
        expect(await prisma.report.count({ where: { status: 'OPEN' } })).toBe(0);
        const again = await api()
            .post(`/api/v1/admin/reports/${first.body.data.id}/resolve`)
            .set(...bearer(admin))
            .send({ action: 'dismiss' });
        expect(again.body.error.code).toBe('REPORT_ALREADY_RESOLVED');

        expect((await notificationsOf(r1)).map((n) => n.type)).toEqual(['report.resolved']);
        expect((await notificationsOf(r2)).map((n) => n.type)).toEqual(['report.resolved']);
        expect((await notificationsOf(customer)).map((n) => n.type)).toEqual(['review.hidden']);
        const audit = await prisma.auditLog.findMany({ orderBy: { action: 'asc' } });
        expect(audit.map((a) => a.action)).toEqual(['report.resolved', 'review.hidden']);

        // a hidden review can't be replied to, and its edits don't move the rating
        const reply = await api()
            .put(`/api/v1/reviews/${review.id}/reply`)
            .set(...bearer(provider))
            .send({ text: 'Hm' });
        expect(reply.body.error.code).toBe('REVIEW_HIDDEN');
        await api()
            .patch(`/api/v1/reviews/${review.id}`)
            .set(...bearer(customer))
            .send({ rating: 5 });
        expect(await rating(service.id)).toEqual({ average: null, count: 0 });
        await api()
            .delete(`/api/v1/reviews/${review.id}`)
            .set(...bearer(customer));
        expect(await rating(service.id)).toEqual({ average: null, count: 0 });
    });

    it('a suspended service stays unpublished for its provider until an admin publishes it', async () => {
        const provider = await makeProvider({ name: 'Omar' });
        const service = await makeService(provider.id, { name: 'Miracle cure' });
        const reporter = await makeCustomer();
        const admin = await makeAdmin();
        const created = await api()
            .post('/api/v1/reports')
            .set(...bearer(reporter))
            .send({ targetType: 'SERVICE', targetId: service.id, reason: 'MISLEADING' });
        const hide = await api()
            .post(`/api/v1/admin/reports/${created.body.data.id}/resolve`)
            .set(...bearer(admin))
            .send({ action: 'hide' });
        expect(hide.body.error.code).toBe('ACTION_NOT_APPLICABLE');
        const suspend = await api()
            .post(`/api/v1/admin/reports/${created.body.data.id}/resolve`)
            .set(...bearer(admin))
            .send({ action: 'suspend', resolution: 'Medical claims' });
        expect(suspend.status).toBe(200);
        expect((await api().get(`/api/v1/services/${service.id}`)).status).toBe(404);
        const own = await api()
            .get(`/api/v1/services/${service.id}`)
            .set(...bearer(provider));
        expect(own.body.data).toMatchObject({ isActive: false, suspended: true });

        const republish = await api()
            .patch(`/api/v1/services/${service.id}`)
            .set(...bearer(provider))
            .send({ isActive: true });
        expect(republish.status).toBe(409);
        expect(republish.body.error.code).toBe('SERVICE_SUSPENDED');
        const [notice] = await notificationsOf(provider);
        expect(notice).toMatchObject({ type: 'service.suspended' });
        expect(notice.body).toContain('Reason: Medical claims');

        const byAdmin = await api()
            .patch(`/api/v1/services/${service.id}`)
            .set(...bearer(admin))
            .send({ isActive: true });
        expect(byAdmin.status).toBe(200);
        expect(byAdmin.body.data).toMatchObject({ isActive: true, suspended: false });
        const audit = await prisma.auditLog.findMany();
        expect(audit.map((a) => a.action).sort()).toEqual(['report.resolved', 'service.suspended']);
    });

    it('dismissing keeps the content; resolved reports are listed newest first', async () => {
        const { review } = await reviewed();
        const reporter = await makeCustomer();
        const admin = await makeAdmin();
        const created = await api()
            .post('/api/v1/reports')
            .set(...bearer(reporter))
            .send({ targetType: 'REVIEW', targetId: review.id, reason: 'OFFENSIVE' });
        const dismiss = await api()
            .post(`/api/v1/admin/reports/${created.body.data.id}/resolve`)
            .set(...bearer(admin))
            .send({ action: 'dismiss' });
        expect(dismiss.body.data).toMatchObject({ status: 'DISMISSED', resolvedBy: { id: admin.id } });
        expect((await prisma.review.findUniqueOrThrow({ where: { id: review.id } })).hiddenAt).toBeNull();
        const [notice] = await notificationsOf(reporter);
        expect(notice.body).toContain('within our guidelines');
        const done = await api()
            .get('/api/v1/admin/reports?status=DISMISSED&targetType=REVIEW')
            .set(...bearer(admin));
        expect(done.body.data).toHaveLength(1);
        const open = await api()
            .get('/api/v1/admin/reports')
            .set(...bearer(admin));
        expect(open.body.data).toHaveLength(0);
        // a report on content that is gone still shows in the queue
        const service = await prisma.review.findUniqueOrThrow({
            where: { id: review.id },
            select: { serviceId: true },
        });
        const second = await api()
            .post('/api/v1/reports')
            .set(...bearer(reporter))
            .send({ targetType: 'SERVICE', targetId: service.serviceId, reason: 'OTHER' });
        await prisma.service.update({ where: { id: service.serviceId }, data: { isActive: false } });
        await prisma.report.update({ where: { id: second.body.data.id }, data: { targetId: review.id } });
        const queue = await api()
            .get('/api/v1/admin/reports?targetType=SERVICE')
            .set(...bearer(admin));
        expect(queue.body.data[0].target).toMatchObject({ exists: false, title: null });
    });
});

describe('calendar feed', () => {
    async function feedScenario() {
        const provider = await makeProvider(
            { name: 'Dr. Salma', timezone: 'Africa/Cairo' },
            { businessName: 'Salma, Clinic' },
        );
        const service = await makeService(provider.id, { name: 'Consultation; long' });
        const customer = await makeCustomer({ name: 'Mona' });
        const confirmed = await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: new Date('2030-01-07T08:00:00Z'),
            status: BookingStatus.CONFIRMED,
            notes: 'First visit,\nbring results',
        });
        const pending = await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: new Date('2030-01-08T08:00:00Z'),
            status: BookingStatus.PENDING,
        });
        const cancelled = await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: new Date('2030-01-09T08:00:00Z'),
            status: BookingStatus.CANCELLED,
        });
        return { provider, customer, confirmed, pending, cancelled };
    }

    it('a secret iCalendar URL with the bookings; rotating or deleting it revokes the old URL', async () => {
        const { provider, customer, confirmed, pending, cancelled } = await feedScenario();
        const off = await api()
            .get('/api/v1/providers/me/calendar-feed')
            .set(...bearer(provider));
        expect(off.body.data).toEqual({ active: false, createdAt: null, lastFetchedAt: null });

        const created = await api()
            .post('/api/v1/providers/me/calendar-feed')
            .set(...bearer(provider));
        expect(created.status).toBe(200);
        const url = new URL(created.body.data.url as string);
        expect(url.pathname).toMatch(/^\/api\/v1\/calendar\/[A-Za-z0-9_-]{43}\.ics$/);
        expect(created.body.data.webcalUrl).toMatch(/^webcal:\/\//);

        const feed = await api().get(url.pathname);
        expect(feed.status).toBe(200);
        expect(feed.headers['content-type']).toBe('text/calendar; charset=utf-8');
        const ics = feed.text;
        expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
        expect(ics).toContain('X-WR-CALNAME:Salma\\, Clinic — bookings');
        expect(ics).toContain(`UID:${confirmed.id}@booking-api`);
        expect(ics).toContain('DTSTART:20300107T080000Z');
        expect(ics).toContain('DTEND:20300107T083000Z');
        expect(ics).toContain('SUMMARY:Consultation\\; long — Mona');
        expect(ics).toContain('Notes: First visit\\,\\nbring results');
        expect(ics).toContain(`UID:${pending.id}@booking-api`);
        expect(ics).toContain('STATUS:TENTATIVE');
        expect(ics).not.toContain(cancelled.id);
        expect(ics).not.toContain(customer.email);
        for (const line of ics.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);

        const status = await api()
            .get('/api/v1/providers/me/calendar-feed')
            .set(...bearer(provider));
        expect(status.body.data).toMatchObject({ active: true, lastFetchedAt: '2030-01-06T12:00:00.000Z' });

        const rotated = await api()
            .post('/api/v1/providers/me/calendar-feed')
            .set(...bearer(provider));
        expect((await api().get(url.pathname)).status).toBe(404);
        const newPath = new URL(rotated.body.data.url as string).pathname;
        expect((await api().get(newPath)).status).toBe(200);

        expect(
            (
                await api()
                    .delete('/api/v1/providers/me/calendar-feed')
                    .set(...bearer(provider))
            ).status,
        ).toBe(204);
        expect((await api().get(newPath)).status).toBe(404);
        expect((await api().get('/api/v1/calendar/not-a-feed.ics')).status).toBe(400);
    });

    it('is for providers only, and stops with a deactivated provider', async () => {
        const provider = await makeProvider();
        const customer = await makeCustomer();
        const asCustomer = await api()
            .post('/api/v1/providers/me/calendar-feed')
            .set(...bearer(customer));
        expect(asCustomer.status).toBe(403);
        const created = await api()
            .post('/api/v1/providers/me/calendar-feed')
            .set(...bearer(provider));
        await prisma.user.update({ where: { id: provider.id }, data: { isActive: false } });
        expect((await api().get(new URL(created.body.data.url as string).pathname)).status).toBe(404);
    });

    it('escapes text and folds long lines (RFC 5545)', () => {
        expect(icsText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne');
        const long = `SUMMARY:${'ب'.repeat(60)}`;
        const folded = foldLine(long);
        const parts = folded.split('\r\n');
        expect(parts.length).toBeGreaterThan(1);
        for (const p of parts) expect(Buffer.byteLength(p)).toBeLessThanOrEqual(75);
        expect(parts.slice(1).every((p) => p.startsWith(' '))).toBe(true);
        expect(parts.map((p, i) => (i === 0 ? p : p.slice(1))).join('')).toBe(long);
        expect(foldLine('SHORT:1')).toBe('SHORT:1');
    });
});

describe('waiting lists', () => {
    /** Cairo provider working only Monday 09:00–09:30: one slot, requested by Hoda. */
    async function fullDay() {
        const provider = await makeProvider({ name: 'Dr. Salma', timezone: 'Africa/Cairo' });
        await prisma.workingHours.create({
            data: { providerId: provider.id, weekday: Weekday.MONDAY, startMinute: 540, endMinute: 570 },
        });
        const service = await makeService(provider.id, { name: 'Consultation', durationMin: 30 });
        const hoda = await makeCustomer({ name: 'Hoda' });
        const booking = await makeBooking({
            customerId: hoda.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: new Date(mondayCairo('09:00')),
            // a request: Hoda may still cancel or move it
            status: BookingStatus.PENDING,
        });
        const mona = await makeCustomer({ name: 'Mona' });
        return { provider, service, hoda, booking, mona };
    }
    const join = (user: User, serviceId: string, date: string) =>
        api()
            .post(`/api/v1/services/${serviceId}/waitlist`)
            .set(...bearer(user))
            .send({ date });

    it('joining checks the day; a cancellation tells everyone waiting, once', async () => {
        const { provider, service, hoda, booking, mona } = await fullDay();
        const sara = await makeCustomer({ name: 'Sara', locale: Locale.ar });

        const res = await join(mona, service.id, '2030-01-07');
        expect(res.status).toBe(201);
        expect(res.body.data).toMatchObject({
            date: '2030-01-07',
            notifiedAt: null,
            service: { id: service.id, provider: { id: provider.id, timezone: 'Africa/Cairo' } },
        });
        expect((await join(mona, service.id, '2030-01-07')).status).toBe(201); // idempotent
        expect((await join(sara, service.id, '2030-01-07')).status).toBe(201);
        expect((await join(mona, service.id, '2030-01-08')).body.error.code).toBe('PROVIDER_NOT_WORKING');
        expect((await join(mona, service.id, '2030-01-05')).body.error.code).toBe('DATE_OUT_OF_RANGE');
        expect((await join(mona, service.id, '2031-01-06')).body.error.code).toBe('DATE_OUT_OF_RANGE');
        expect((await join(provider, service.id, '2030-01-07')).status).toBe(403);

        const mine = await api()
            .get('/api/v1/me/waitlist')
            .set(...bearer(mona));
        expect(mine.body.data).toHaveLength(1);

        // Hoda cancels: the slot is free again
        const cancel = await api()
            .post(`/api/v1/bookings/${booking.id}/cancel`)
            .set(...bearer(hoda))
            .send({ reason: 'Travelling' });
        expect(cancel.status).toBe(200);
        clearEmails();
        await drainJobs();
        const monaNotice = (await notificationsOf(mona)).find((n) => n.type === 'waitlist.slot-opened');
        expect(monaNotice?.title).toBe('A time opened up: Consultation');
        expect(monaNotice?.body).toContain('Monday 7 January 2030');
        const saraNotice = (await notificationsOf(sara)).find((n) => n.type === 'waitlist.slot-opened');
        expect(saraNotice?.title).toBe('توفر موعد: Consultation');
        expect(sentEmails.filter((e) => e.subject.includes('Consultation') && e.to !== provider.email)).toHaveLength(2);
        const entry = await prisma.waitlistEntry.findFirstOrThrow({ where: { customerId: mona.id } });
        expect(entry.notifiedAt).not.toBeNull();

        // the day has a free time now: nobody can join, and nothing is sent twice
        expect((await join(mona, service.id, '2030-01-07')).body.error.code).toBe('SLOTS_AVAILABLE');
        await drainJobs();
        expect((await notificationsOf(mona)).filter((n) => n.type === 'waitlist.slot-opened')).toHaveLength(1);

        const leave = await api()
            .delete(`/api/v1/services/${service.id}/waitlist?date=2030-01-07`)
            .set(...bearer(mona));
        expect(leave.status).toBe(204);
        expect(await prisma.waitlistEntry.count({ where: { customerId: mona.id } })).toBe(0);
    });

    it('two jobs for the same day tell each person once', async () => {
        const { provider, service, mona } = await fullDay();
        await join(mona, service.id, '2030-01-07');
        await prisma.booking.updateMany({ data: { status: BookingStatus.CANCELLED } });
        const payload = { providerId: provider.id, from: mondayCairo('09:00'), to: mondayCairo('09:30') };
        const results = await Promise.all([notifyWaitlist(payload), notifyWaitlist(payload), notifyWaitlist(payload)]);
        expect(results.reduce((a, b) => a + b, 0)).toBe(1);
        expect((await notificationsOf(mona)).filter((n) => n.type === 'waitlist.slot-opened')).toHaveLength(1);
        expect(await prisma.job.count({ where: { name: 'email.send' } })).toBe(1);
    });

    it('moving a booking to another day, or removing time off, frees the old time', async () => {
        const { provider, service, hoda, booking, mona } = await fullDay();
        await prisma.workingHours.create({
            data: { providerId: provider.id, weekday: Weekday.TUESDAY, startMinute: 540, endMinute: 600 },
        });
        await join(mona, service.id, '2030-01-07');
        const moved = await api()
            .post(`/api/v1/bookings/${booking.id}/reschedule`)
            .set(...bearer(hoda))
            .send({ startAt: '2030-01-08T07:00:00.000Z' });
        expect(moved.status).toBe(200);
        await drainJobs();
        expect((await notificationsOf(mona)).map((n) => n.type)).toContain('waitlist.slot-opened');

        // Tuesday is now full (the moved booking + time off for the rest)
        const off = await prisma.timeOff.create({
            data: {
                providerId: provider.id,
                startAt: new Date('2030-01-08T07:30:00Z'),
                endAt: new Date('2030-01-08T08:00:00Z'),
            },
        });
        const sara = await makeCustomer();
        expect((await join(sara, service.id, '2030-01-08')).status).toBe(201);
        const del = await api()
            .delete(`/api/v1/providers/me/time-off/${off.id}`)
            .set(...bearer(provider));
        expect(del.status).toBe(204);
        await drainJobs();
        expect((await notificationsOf(sara)).map((n) => n.type)).toContain('waitlist.slot-opened');
    });

    it('a freed time that does not fit the waited service tells nobody', async () => {
        const { provider, booking, hoda } = await fullDay();
        const long = await makeService(provider.id, { name: 'Long session', durationMin: 60 });
        const mona = await makeCustomer();
        // the 60-minute service never fits the 30-minute day
        expect((await join(mona, long.id, '2030-01-07')).status).toBe(201);
        await api()
            .post(`/api/v1/bookings/${booking.id}/cancel`)
            .set(...bearer(hoda))
            .send({ reason: 'x' });
        await drainJobs();
        expect(await notificationsOf(mona)).toHaveLength(0);
        expect((await prisma.waitlistEntry.findFirstOrThrow({ where: { customerId: mona.id } })).notifiedAt).toBeNull();
    });
});
