import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { lockProviderSchedule } from '../src/modules/bookings/bookings.service';
import { truncateAll } from './helpers/db';
import { clearEmails, sentEmails } from './helpers/email';
import { bearer, DEFAULT_PASSWORD, makeAdmin, makeCustomer, makeProvider, makeService } from './helpers/factories';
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

const APPLY = '/api/v1/me/provider-application';
const ADMIN = '/api/v1/admin';

async function applyAs(user: { id: string; role: 'CUSTOMER' | 'PROVIDER' | 'ADMIN' }, body: object = {}) {
    return request(app)
        .post(APPLY)
        .set(...bearer(user))
        .send({ businessName: 'Salma Dental Clinic', message: '10 years of practice', ...body });
}

describe('applying to become a provider (P10-1)', () => {
    it('a customer applies once; the application waits for review with their time zone', async () => {
        const customer = await makeCustomer({ timezone: 'Africa/Cairo' });
        const res = await applyAs(customer);
        expect(res.status).toBe(201);
        expect(res.headers.location).toBe(APPLY);
        expect(res.body.data).toMatchObject({
            businessName: 'Salma Dental Clinic',
            message: '10 years of practice',
            timezone: 'Africa/Cairo',
            status: 'PENDING',
            decisionReason: null,
            reviewedAt: null,
        });
        const mine = await request(app)
            .get(APPLY)
            .set(...bearer(customer));
        expect(mine.body.data.id).toBe(res.body.data.id);
    });

    it('only one application can be pending, even for concurrent requests', async () => {
        const customer = await makeCustomer();
        const results = await Promise.all([applyAs(customer), applyAs(customer), applyAs(customer)]);
        expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
        expect(results.find((r) => r.status === 409)?.body.error.code).toBe('APPLICATION_PENDING');
        expect(await prisma.providerApplication.count()).toBe(1);
    });

    it('providers and admins cannot apply', async () => {
        for (const user of [await makeProvider(), await makeAdmin()]) {
            const res = await applyAs(user);
            expect(res.status).toBe(403);
            expect(res.body.error.code).toBe('NOT_A_CUSTOMER');
        }
    });

    it('validates the business name and the time zone', async () => {
        const customer = await makeCustomer();
        const res = await applyAs(customer, { businessName: 'x', timezone: 'Mars/Olympus' });
        expect(res.status).toBe(400);
        expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
            'businessName',
            'timezone',
        ]);
    });

    it('404 when the user never applied', async () => {
        const res = await request(app)
            .get(APPLY)
            .set(...bearer(await makeCustomer()));
        expect(res.status).toBe(404);
    });
});

describe('reviewing applications (admin)', () => {
    it('is admin-only', async () => {
        const customer = await makeCustomer();
        expect((await request(app).get(`${ADMIN}/provider-applications`)).status).toBe(401);
        const res = await request(app)
            .get(`${ADMIN}/provider-applications`)
            .set(...bearer(customer));
        expect(res.status).toBe(403);
    });

    it('lists the pending queue oldest first with the applicant', async () => {
        const admin = await makeAdmin();
        const first = await makeCustomer({ name: 'First' });
        const second = await makeCustomer({ name: 'Second' });
        await applyAs(first);
        // make the first one clearly older (the DB default uses the real clock, not the frozen one)
        await prisma.providerApplication.updateMany({ data: { createdAt: new Date('2020-01-01T00:00:00Z') } });
        await applyAs(second);
        const res = await request(app)
            .get(`${ADMIN}/provider-applications`)
            .set(...bearer(admin));
        expect(res.body.data.map((a: { applicant: { name: string } }) => a.applicant.name)).toEqual([
            'First',
            'Second',
        ]);
        expect(res.body.meta.total).toBe(2);
        expect(res.body.data[0].applicant).toEqual(
            expect.objectContaining({ email: first.email, isActive: true, memberSince: expect.any(String) }),
        );
    });

    it('approval makes the applicant a provider at once, applies the time zone, audits and emails', async () => {
        const admin = await makeAdmin({ name: 'Root' });
        const customer = await makeCustomer({ timezone: 'UTC' });
        const applied = await applyAs(customer, { timezone: 'Africa/Cairo' });

        const res = await request(app)
            .post(`${ADMIN}/provider-applications/${applied.body.data.id}/approve`)
            .set(...bearer(admin))
            .send({ note: 'documents checked' });
        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({
            status: 'APPROVED',
            decisionReason: 'documents checked',
            reviewedBy: { id: admin.id, name: 'Root' },
        });
        const user = await prisma.user.findUniqueOrThrow({ where: { id: customer.id } });
        expect(user).toMatchObject({ role: 'PROVIDER', timezone: 'Africa/Cairo' });

        // the old access token now carries provider rights (the role is re-read on every request)
        const service = await request(app)
            .post('/api/v1/services')
            .set(...bearer(customer))
            .send({ name: 'Check-up', durationMin: 30, price: 200 });
        expect(service.status).toBe(201);

        const audit = await request(app)
            .get(`${ADMIN}/audit-log`)
            .query({ targetId: applied.body.data.id })
            .set(...bearer(admin));
        expect(audit.body.data).toEqual([
            expect.objectContaining({
                action: 'provider_application.approved',
                actor: { id: admin.id, name: 'Root' },
                details: expect.objectContaining({ userId: customer.id, from: 'CUSTOMER', to: 'PROVIDER' }),
            }),
        ]);

        expect(sentEmails).toHaveLength(0); // sent after commit, by the worker
        await drainJobs();
        expect(sentEmails).toEqual([
            expect.objectContaining({ to: customer.email, subject: 'You can now offer services' }),
        ]);
    });

    it('a decision is taken once, even when two admins click at the same time', async () => {
        const [a1, a2] = [await makeAdmin(), await makeAdmin()];
        const applied = await applyAs(await makeCustomer());
        const id = applied.body.data.id as string;
        const results = await Promise.all([
            request(app)
                .post(`${ADMIN}/provider-applications/${id}/approve`)
                .set(...bearer(a1))
                .send({}),
            request(app)
                .post(`${ADMIN}/provider-applications/${id}/reject`)
                .set(...bearer(a2))
                .send({ reason: 'incomplete profile' }),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(results.find((r) => r.status === 409)?.body.error.code).toBe('APPLICATION_ALREADY_DECIDED');
        expect(await prisma.auditLog.count()).toBe(1);
        expect(await prisma.job.count()).toBe(1);
    });

    it('rejection needs a reason, emails it, and the customer may apply again', async () => {
        const admin = await makeAdmin();
        const customer = await makeCustomer();
        const id = (await applyAs(customer)).body.data.id as string;

        const noReason = await request(app)
            .post(`${ADMIN}/provider-applications/${id}/reject`)
            .set(...bearer(admin))
            .send({});
        expect(noReason.status).toBe(400);

        const res = await request(app)
            .post(`${ADMIN}/provider-applications/${id}/reject`)
            .set(...bearer(admin))
            .send({ reason: 'Please add your license number' });
        expect(res.body.data).toMatchObject({ status: 'REJECTED', decisionReason: 'Please add your license number' });
        expect((await prisma.user.findUniqueOrThrow({ where: { id: customer.id } })).role).toBe('CUSTOMER');

        await drainJobs();
        expect(sentEmails[0]).toMatchObject({ to: customer.email, subject: 'Your provider application' });
        expect(sentEmails[0].text).toContain('Please add your license number');

        expect((await applyAs(customer)).status).toBe(201);
    });

    it('cannot approve a disabled account; the application stays pending', async () => {
        const admin = await makeAdmin();
        const customer = await makeCustomer();
        const id = (await applyAs(customer)).body.data.id as string;
        await prisma.user.update({ where: { id: customer.id }, data: { isActive: false } });
        const res = await request(app)
            .post(`${ADMIN}/provider-applications/${id}/approve`)
            .set(...bearer(admin))
            .send({});
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe('USER_INACTIVE');
        expect((await prisma.providerApplication.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
    });
});

describe('user management (admin)', () => {
    it('searches users by name or email, role and status', async () => {
        const admin = await makeAdmin();
        await makeCustomer({ name: 'Mona Adel', email: 'mona@example.com' });
        await makeProvider({ name: 'Dr. Salma', email: 'salma@clinic.example' });
        await makeCustomer({ name: 'Old Account', isActive: false });

        const byQuery = await request(app)
            .get(`${ADMIN}/users`)
            .query({ q: 'CLINIC' })
            .set(...bearer(admin));
        expect(byQuery.body.data.map((u: { name: string }) => u.name)).toEqual(['Dr. Salma']);

        const inactive = await request(app)
            .get(`${ADMIN}/users`)
            .query({ isActive: 'false' })
            .set(...bearer(admin));
        expect(inactive.body.data.map((u: { name: string }) => u.name)).toEqual(['Old Account']);

        const customers = await request(app)
            .get(`${ADMIN}/users`)
            .query({ role: 'CUSTOMER' })
            .set(...bearer(admin));
        expect(customers.body.meta.total).toBe(2);
        expect(JSON.stringify(customers.body)).not.toMatch(/passwordHash/);
    });

    it('shows a user with activity counts', async () => {
        const admin = await makeAdmin();
        const { provider, service, customer } = await bookingScenario();
        await request(app)
            .post('/api/v1/bookings')
            .set(...bearer(customer))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        const res = await request(app)
            .get(`${ADMIN}/users/${provider.id}`)
            .set(...bearer(admin));
        expect(res.body.data).toMatchObject({
            id: provider.id,
            role: 'PROVIDER',
            isActive: true,
            stats: { activeServices: 1, upcomingBookingsAsProvider: 1, upcomingBookingsAsCustomer: 0 },
        });
    });

    it('admins cannot change their own account', async () => {
        const admin = await makeAdmin();
        const res = await request(app)
            .patch(`${ADMIN}/users/${admin.id}`)
            .set(...bearer(admin))
            .send({ role: 'CUSTOMER' });
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('SELF_MODIFICATION');
    });

    it('requires a change', async () => {
        const admin = await makeAdmin();
        const res = await request(app)
            .patch(`${ADMIN}/users/${(await makeCustomer()).id}`)
            .set(...bearer(admin))
            .send({ reason: 'nothing' });
        expect(res.status).toBe(400);
    });

    it('a provider with upcoming bookings cannot be demoted', async () => {
        const admin = await makeAdmin();
        const { provider, service, customer } = await bookingScenario();
        await request(app)
            .post('/api/v1/bookings')
            .set(...bearer(customer))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        const res = await request(app)
            .patch(`${ADMIN}/users/${provider.id}`)
            .set(...bearer(admin))
            .send({ role: 'CUSTOMER' });
        expect(res.status).toBe(409);
        expect(res.body.error).toMatchObject({
            code: 'PROVIDER_HAS_UPCOMING_BOOKINGS',
            details: { upcomingBookings: 1 },
        });
        expect((await prisma.user.findUniqueOrThrow({ where: { id: provider.id } })).role).toBe('PROVIDER');
    });

    it('demoting a provider archives their services and is audited with the reason', async () => {
        const admin = await makeAdmin();
        const provider = await makeProvider();
        await makeService(provider.id);
        await makeService(provider.id, { name: 'Second' });
        const res = await request(app)
            .patch(`${ADMIN}/users/${provider.id}`)
            .set(...bearer(admin))
            .send({ role: 'CUSTOMER', reason: 'closed the practice' });
        expect(res.status).toBe(200);
        expect(res.body.data.role).toBe('CUSTOMER');
        expect(await prisma.service.count({ where: { providerId: provider.id, isActive: true } })).toBe(0);
        const entry = await prisma.auditLog.findFirstOrThrow({ where: { targetId: provider.id } });
        expect(entry).toMatchObject({
            action: 'user.role_changed',
            actorId: admin.id,
            details: { from: 'PROVIDER', to: 'CUSTOMER', archivedServices: 2, reason: 'closed the practice' },
        });
    });

    it('granting the provider role directly settles a pending application', async () => {
        const admin = await makeAdmin();
        const customer = await makeCustomer();
        await applyAs(customer);
        await request(app)
            .patch(`${ADMIN}/users/${customer.id}`)
            .set(...bearer(admin))
            .send({ role: 'PROVIDER' });
        const application = await prisma.providerApplication.findFirstOrThrow({ where: { userId: customer.id } });
        expect(application).toMatchObject({ status: 'APPROVED', reviewedById: admin.id });
    });

    it('deactivation signs the user out everywhere and hides a provider from the catalog', async () => {
        const admin = await makeAdmin();
        const provider = await makeProvider({ email: 'p@example.com' });
        await makeService(provider.id);
        const login = await request(app)
            .post('/api/v1/auth/login')
            .send({ email: 'p@example.com', password: DEFAULT_PASSWORD });
        const cookie = (login.headers['set-cookie'] as unknown as string[]).find((c) =>
            c.startsWith('refresh_token='),
        )!;
        expect((await request(app).get('/api/v1/services')).body.meta.total).toBe(1);

        const res = await request(app)
            .patch(`${ADMIN}/users/${provider.id}`)
            .set(...bearer(admin))
            .send({ isActive: false, reason: 'fraud report' });
        expect(res.body.data.isActive).toBe(false);

        const me = await request(app)
            .get('/api/v1/me')
            .set('Authorization', `Bearer ${login.body.data.accessToken as string}`);
        expect(me.status).toBe(401);
        expect(me.body.error.code).toBe('ACCOUNT_DISABLED');
        expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie)).status).toBe(401);
        expect((await request(app).get('/api/v1/services')).body.meta.total).toBe(0);
        expect((await prisma.auditLog.findFirstOrThrow({ where: { targetId: provider.id } })).details).toMatchObject({
            revokedSessions: 1,
            reason: 'fraud report',
        });

        // reactivation: can sign in again
        await request(app)
            .patch(`${ADMIN}/users/${provider.id}`)
            .set(...bearer(admin))
            .send({ isActive: true });
        const again = await request(app)
            .post('/api/v1/auth/login')
            .send({ email: 'p@example.com', password: DEFAULT_PASSWORD });
        expect(again.status).toBe(200);
        expect(await prisma.auditLog.count({ where: { targetId: provider.id } })).toBe(2);
    });

    it('a booking that waited on the provider lock is refused once the provider was deactivated', async () => {
        const { provider, service, customer } = await bookingScenario();
        let booking!: Promise<request.Response>;
        await prisma.$transaction(
            async (tx) => {
                // hold the provider's schedule lock, as an admin deactivation does
                await lockProviderSchedule(tx, provider.id);
                booking = request(app)
                    .post('/api/v1/bookings')
                    .set(...bearer(customer))
                    .send({ serviceId: service.id, startAt: mondayCairo('10:00') })
                    .then((r) => r);
                // wait until the booking request is queued behind the lock
                for (let i = 0; i < 100; i++) {
                    const [{ waiting }] = await prisma.$queryRaw<{ waiting: bigint }[]>`
                        SELECT count(*) AS waiting FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`;
                    if (waiting > 0n) break;
                    await new Promise((r) => setTimeout(r, 20));
                }
                await tx.user.update({ where: { id: provider.id }, data: { isActive: false } });
            },
            { timeout: 10_000 },
        );
        const res = await booking;
        expect(res.status).toBe(404);
        expect(await prisma.booking.count()).toBe(0);
    });
});
