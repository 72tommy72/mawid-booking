import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { BookingStatus, type User } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { bearer, makeAdmin, makeBooking, makeCustomer, makeProvider, makeService } from './helpers/factories';
import { freezeClock, NOW, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    freezeClock();
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

const api = () => request(app);
const HOUR = 3_600_000;
const at = (hoursFromNow: number) => new Date(NOW.getTime() + hoursFromNow * HOUR);

describe('profile (P10-5)', () => {
    it('updates name, phone and time zone', async () => {
        const user = await makeCustomer();
        const res = await api()
            .patch('/api/v1/me')
            .set(...bearer(user))
            .send({ name: 'Mona Adel', phone: '+20 100 000 0000', timezone: 'Africa/Cairo' });
        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ name: 'Mona Adel', phone: '+20 100 000 0000', timezone: 'Africa/Cairo' });
        const cleared = await api()
            .patch('/api/v1/me')
            .set(...bearer(user))
            .send({ phone: null });
        expect(cleared.body.data.phone).toBeNull();
    });

    it('rejects invalid values and never touches role or email', async () => {
        const user = await makeCustomer();
        const bad = await api()
            .patch('/api/v1/me')
            .set(...bearer(user))
            .send({ timezone: 'Nowhere/City', phone: 'call me' });
        expect(bad.status).toBe(400);
        const escalate = await api()
            .patch('/api/v1/me')
            .set(...bearer(user))
            .send({ role: 'ADMIN', email: 'x@example.com' });
        expect(escalate.status).toBe(400); // unknown keys are dropped, leaving nothing to update
        const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
        expect(row).toMatchObject({ role: 'CUSTOMER', email: user.email });
    });
});

async function world() {
    const admin = await makeAdmin();
    const salma = await makeProvider({ name: 'Dr. Salma' });
    const omar = await makeProvider({ name: 'Omar' });
    const consult = await makeService(salma.id, { name: 'Consultation', price: 400 });
    const followUp = await makeService(salma.id, { name: 'Follow-up', price: 200 });
    const cut = await makeService(omar.id, { name: 'Haircut', price: 150, currency: 'USD' });
    const [c1, c2] = [await makeCustomer(), await makeCustomer()];
    let n = 0;
    const book = (
        customer: User,
        service: { id: string; providerId: string; price: unknown },
        status: BookingStatus,
        hours: number,
    ) =>
        makeBooking({
            customerId: customer.id,
            providerId: service.providerId,
            serviceId: service.id,
            status,
            priceAmount: Number(service.price),
            currency: service === cut ? 'USD' : 'EGP',
            // distinct start times so no two bookings overlap
            startAt: at(hours + (n++ % 7) / 10),
        });
    // last 30 days
    await book(c1, consult, BookingStatus.COMPLETED, -24 * 3);
    await book(c2, consult, BookingStatus.COMPLETED, -24 * 4);
    await book(c1, followUp, BookingStatus.COMPLETED, -24 * 5);
    await book(c2, consult, BookingStatus.NO_SHOW, -24 * 6);
    await book(c1, consult, BookingStatus.CANCELLED, -24 * 7);
    await book(c2, cut, BookingStatus.COMPLETED, -24 * 8);
    // older than 30 days: outside the default period
    await book(c1, consult, BookingStatus.COMPLETED, -24 * 40);
    // upcoming
    await book(c1, consult, BookingStatus.PENDING, 24);
    await book(c2, followUp, BookingStatus.CONFIRMED, 48);
    await book(c1, cut, BookingStatus.CONFIRMED, 24 * 10);
    await prisma.service.update({ where: { id: consult.id }, data: { ratingCount: 2, ratingSum: 9, ratingAvg: 4.5 } });
    return { admin, salma, omar, consult, followUp, cut, c1, c2 };
}

describe('admin statistics (P10-5)', () => {
    it('summarizes bookings, revenue per currency, users and top providers for the last 30 days', async () => {
        const { admin, salma, omar } = await world();
        await prisma.providerApplication.create({
            data: { userId: (await makeCustomer()).id, businessName: 'Gym', timezone: 'UTC' },
        });
        const res = await api()
            .get('/api/v1/admin/stats')
            .set(...bearer(admin));
        expect(res.status).toBe(200);
        const s = res.body.data;
        expect(s.period).toEqual({ from: at(-24 * 30).toISOString(), to: NOW.toISOString() });
        expect(s.bookings).toEqual({
            total: 6,
            byStatus: {
                AWAITING_PAYMENT: 0,
                PENDING: 0,
                CONFIRMED: 0,
                CANCELLED: 1,
                COMPLETED: 4,
                REJECTED: 0,
                EXPIRED: 0,
                NO_SHOW: 1,
            },
            cancellationRate: 0.1667,
            noShowRate: 0.2,
            revenue: [
                { currency: 'EGP', amount: 1000 },
                { currency: 'USD', amount: 150 },
            ],
        });
        expect(s.users).toEqual({
            total: 6,
            byRole: { CUSTOMER: 3, PROVIDER: 2, ADMIN: 1 },
            newInPeriod: 0, // created "now" by the real clock, after the frozen period
            inactive: 0,
        });
        expect(s.pendingProviderApplications).toBe(1);
        expect(s.topProviders).toEqual([
            { id: salma.id, name: 'Dr. Salma', bookings: 3 },
            { id: omar.id, name: 'Omar', bookings: 1 },
        ]);
    });

    it('accepts an explicit period and validates it', async () => {
        const { admin } = await world();
        const all = await api()
            .get('/api/v1/admin/stats')
            .query({ from: at(-24 * 60).toISOString(), to: at(24 * 30).toISOString() })
            .set(...bearer(admin));
        expect(all.body.data.bookings.total).toBe(10);

        const reversed = await api()
            .get('/api/v1/admin/stats')
            .query({ from: NOW.toISOString(), to: at(-1).toISOString() })
            .set(...bearer(admin));
        expect(reversed.status).toBe(400);
        const tooLong = await api()
            .get('/api/v1/admin/stats')
            .query({ from: at(-24 * 400).toISOString() })
            .set(...bearer(admin));
        expect(tooLong.status).toBe(400);
    });

    it('is admin-only', async () => {
        const { salma } = await world();
        expect(
            (
                await api()
                    .get('/api/v1/admin/stats')
                    .set(...bearer(salma))
            ).status,
        ).toBe(403);
    });
});

describe('provider dashboard statistics (P10-5)', () => {
    it("covers only the provider's own bookings, plus upcoming load, rating and top services", async () => {
        const { salma, consult, followUp } = await world();
        const res = await api()
            .get('/api/v1/providers/me/stats')
            .set(...bearer(salma));
        expect(res.status).toBe(200);
        const s = res.body.data;
        expect(s.bookings).toMatchObject({
            total: 5,
            cancellationRate: 0.2,
            noShowRate: 0.25,
            revenue: [{ currency: 'EGP', amount: 1000 }],
        });
        expect(s.upcoming).toEqual({ next7Days: 2, awaitingConfirmation: 1 });
        expect(s.rating).toEqual({ average: 4.5, count: 2 });
        expect(s.topServices).toEqual([
            { id: consult.id, name: 'Consultation', bookings: 2 },
            { id: followUp.id, name: 'Follow-up', bookings: 1 },
        ]);
    });

    it('is provider-only', async () => {
        const { c1 } = await world();
        expect(
            (
                await api()
                    .get('/api/v1/providers/me/stats')
                    .set(...bearer(c1))
            ).status,
        ).toBe(403);
    });
});

describe('admin booking oversight (P10-5)', () => {
    it('lists every booking with filters and keyset pages', async () => {
        const { admin, salma, c1 } = await world();
        const all = await api()
            .get('/api/v1/admin/bookings')
            .query({ limit: 4 })
            .set(...bearer(admin));
        expect(all.status).toBe(200);
        expect(all.body.data).toHaveLength(4);
        const seen = all.body.data.map((b: { id: string }) => b.id);
        let cursor = all.body.meta.nextCursor as string | null;
        while (cursor) {
            const next = await api()
                .get('/api/v1/admin/bookings')
                .query({ limit: 4, cursor })
                .set(...bearer(admin));
            seen.push(...next.body.data.map((b: { id: string }) => b.id));
            cursor = next.body.meta.nextCursor;
        }
        expect(new Set(seen).size).toBe(10);

        const filtered = await api()
            .get('/api/v1/admin/bookings')
            .query({ providerId: salma.id, customerId: c1.id, status: 'COMPLETED' })
            .set(...bearer(admin));
        expect(filtered.body.data).toHaveLength(3);
        for (const b of filtered.body.data)
            expect(b).toMatchObject({ status: 'COMPLETED', provider: { id: salma.id } });
    });

    it('an admin cancellation needs a reason and is audited', async () => {
        const { admin, c1, consult } = await world();
        const upcoming = await prisma.booking.findFirstOrThrow({
            where: { customerId: c1.id, serviceId: consult.id, status: 'PENDING' },
        });
        const noReason = await api()
            .post(`/api/v1/bookings/${upcoming.id}/cancel`)
            .set(...bearer(admin))
            .send({});
        expect(noReason.status).toBe(422);
        const res = await api()
            .post(`/api/v1/bookings/${upcoming.id}/cancel`)
            .set(...bearer(admin))
            .send({ reason: 'provider emergency' });
        expect(res.status).toBe(200);
        const log = await api()
            .get('/api/v1/admin/audit-log')
            .query({ targetType: 'Booking', targetId: upcoming.id })
            .set(...bearer(admin));
        expect(log.body.data).toEqual([
            expect.objectContaining({
                action: 'booking.cancelled_by_admin',
                actor: expect.objectContaining({ id: admin.id }),
                details: { from: 'PENDING', to: 'CANCELLED', reason: 'provider emergency' },
            }),
        ]);
    });
});
