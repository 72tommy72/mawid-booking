import sharp from 'sharp';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { BookingStatus, TokenPurpose } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { clearEmails, lastTokenSentTo, sentEmails } from './helpers/email';
import {
    bearer,
    DEFAULT_PASSWORD,
    makeAdmin,
    makeBooking,
    makeCustomer,
    makeProvider,
    makeService,
} from './helpers/factories';
import { drainJobs } from './helpers/jobs';
import { addServiceImage, setAvatar } from '../src/modules/media/media.service';
import { updateOwnProfile } from '../src/modules/providers/provider-profile';
import { freezeClock, NOW, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    clearEmails();
});
afterEach(() => restoreClock());
afterAll(() => prisma.$disconnect());

const api = () => request(app);
type Who = { id: string; role: 'CUSTOMER' | 'PROVIDER' | 'ADMIN' };

const login = (email: string, password = DEFAULT_PASSWORD) =>
    api().post('/api/v1/auth/login').send({ email, password });
const changeEmail = (user: Who, newEmail: string, password = DEFAULT_PASSWORD) =>
    api()
        .post('/api/v1/me/email')
        .set(...bearer(user))
        .send({ newEmail, password });
const confirm = (token: string) => api().post('/api/v1/auth/email-change/confirm').send({ token });
const deleteAccount = (user: Who, password = DEFAULT_PASSWORD) =>
    api()
        .post('/api/v1/me/delete')
        .set(...bearer(user))
        .send({ password });

describe('email change', () => {
    it('moves the account to a confirmed new address and tells the old one', async () => {
        const user = await makeCustomer({ name: 'Mona', email: 'mona@example.com' });
        const res = await changeEmail(user, '  Mona.New@Example.com ');
        expect(res.status).toBe(202);
        expect(res.body.data.pendingEmail).toBe('mona.new@example.com');
        // nothing changes until the link is opened
        expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe('mona@example.com');

        const token = lastTokenSentTo('mona.new@example.com');
        const confirmed = await confirm(token);
        expect(confirmed.status).toBe(200);
        expect(confirmed.body.data).toEqual({ email: 'mona.new@example.com' });

        const me = await api()
            .get('/api/v1/me')
            .set(...bearer(user));
        expect(me.body.data).toMatchObject({ email: 'mona.new@example.com', emailVerified: true });
        const requested = sentEmails.find((e) => e.to === 'mona@example.com');
        expect(requested?.subject).toBe('Email change requested'); // the owner hears about the request at once
        expect(requested?.text).toContain('m***@example.com');
        const notice = sentEmails.find((e) => e.subject === 'Your email address was changed');
        expect(notice?.to).toBe('mona@example.com');
        expect(notice?.text).toContain('m***@example.com');
        expect(notice?.text).not.toContain('mona.new@example.com');

        expect((await login('mona.new@example.com')).status).toBe(200);
        expect((await login('mona@example.com')).status).toBe(401);
        expect((await confirm(token)).body.error.code).toBe('INVALID_TOKEN'); // single use
        expect(await prisma.auditLog.findFirst({ where: { action: 'user.email_changed' } })).toMatchObject({
            actorId: user.id,
            details: { from: 'm***@example.com', to: 'm***@example.com' },
        });
    });

    it('needs the password and a different address', async () => {
        const user = await makeCustomer({ email: 'sara@example.com' });
        expect((await changeEmail(user, 'x@example.com', 'wrong password')).body.error.code).toBe('INVALID_PASSWORD');
        expect((await changeEmail(user, 'SARA@example.com')).body.error.code).toBe('SAME_EMAIL');
        expect((await changeEmail(user, 'not-an-email')).status).toBe(400);
        expect(sentEmails).toHaveLength(0);
    });

    it("doesn't reveal registered addresses: their owner gets a notice, not a link", async () => {
        const user = await makeCustomer();
        await makeCustomer({ email: 'taken@example.com' });
        const res = await changeEmail(user, 'taken@example.com');
        expect(res.status).toBe(202);
        expect(res.body.data.message).toBe((await changeEmail(user, 'free@example.com')).body.data.message);
        const notice = sentEmails.find((e) => e.to === 'taken@example.com');
        expect(notice?.subject).toBe('This email address is already registered');
        expect(notice?.text).not.toMatch(/token=/);
        expect(
            await prisma.oneTimeToken.count({
                where: { purpose: TokenPurpose.EMAIL_CHANGE, newEmail: 'taken@example.com' },
            }),
        ).toBe(0);
    });

    it('a newer request voids the older link; an address registered meanwhile is refused', async () => {
        const user = await makeCustomer();
        await changeEmail(user, 'first@example.com');
        const first = lastTokenSentTo('first@example.com');
        await changeEmail(user, 'second@example.com');
        expect((await confirm(first)).body.error.code).toBe('INVALID_TOKEN');

        const second = lastTokenSentTo('second@example.com');
        await makeCustomer({ email: 'second@example.com' }); // someone else registers it first
        const res = await confirm(second);
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('EMAIL_TAKEN');
    });

    it('a new password cancels a pending change (a thief with the old password loses the link)', async () => {
        const user = await makeCustomer({ email: 'owner@example.com' });
        await changeEmail(user, 'thief@example.com');
        const stolen = lastTokenSentTo('thief@example.com');
        await api().post('/api/v1/auth/password/forgot').send({ email: 'owner@example.com' });
        await api()
            .post('/api/v1/auth/password/reset')
            .send({ token: lastTokenSentTo('owner@example.com'), password: 'a brand new password' });
        expect((await confirm(stolen)).body.error.code).toBe('INVALID_TOKEN');

        await changeEmail(user, 'thief2@example.com', 'a brand new password');
        const again = lastTokenSentTo('thief2@example.com');
        await api()
            .post('/api/v1/auth/password/change')
            .set(...bearer(user))
            .send({ currentPassword: 'a brand new password', newPassword: 'yet another password' });
        expect((await confirm(again)).body.error.code).toBe('INVALID_TOKEN');
        expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe('owner@example.com');
    });

    it('placeholder addresses of deleted accounts can never be registered or claimed', async () => {
        const user = await makeCustomer();
        const reserved = `deleted-${user.id}@deleted.invalid`;
        const register = await api()
            .post('/api/v1/auth/register')
            .send({ name: 'Squatter', email: reserved, password: 'a long password' });
        expect(register.status).toBe(400);
        expect((await changeEmail(user, 'someone@mail.invalid')).status).toBe(400);
        expect((await deleteAccount(user)).status).toBe(204);
    });

    it('password reset links sent to the old address stop working', async () => {
        const user = await makeCustomer({ email: 'old@example.com' });
        await api().post('/api/v1/auth/password/forgot').send({ email: 'old@example.com' });
        const reset = lastTokenSentTo('old@example.com');
        await changeEmail(user, 'new@example.com');
        await confirm(lastTokenSentTo('new@example.com'));
        const res = await api()
            .post('/api/v1/auth/password/reset')
            .send({ token: reset, password: 'a new password 1' });
        expect(res.body.error.code).toBe('INVALID_TOKEN');
    });
});

describe('account deletion', () => {
    it('cancels upcoming bookings, erases personal data and keeps the history of others', async () => {
        const provider = await makeProvider({ name: 'Omar' });
        const service = await makeService(provider.id, { name: 'Haircut' });
        const customer = await makeCustomer({ name: 'Mona Adel', email: 'mona@example.com', phone: '+201000000009' });
        const upcoming = await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            status: BookingStatus.CONFIRMED,
        });
        const past = await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: new Date('2025-03-01T10:00:00Z'),
            status: BookingStatus.COMPLETED,
        });
        await prisma.review.create({
            data: { bookingId: past.id, userId: customer.id, serviceId: service.id, rating: 5, comment: 'Great' },
        });
        const avatar = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#39c' } })
            .png()
            .toBuffer();
        await api()
            .put('/api/v1/me/avatar')
            .set(...bearer(customer))
            .attach('file', avatar, 'me.png');
        const session = await login('mona@example.com');

        expect((await deleteAccount(customer, 'wrong')).body.error.code).toBe('INVALID_PASSWORD');
        const res = await deleteAccount(customer);
        expect(res.status).toBe(204);

        const row = await prisma.user.findUniqueOrThrow({ where: { id: customer.id } });
        expect(row).toMatchObject({
            name: 'Deleted user',
            email: `deleted-${customer.id}@deleted.invalid`,
            phone: null,
            isActive: false,
            avatarId: null,
            emailVerifiedAt: null,
        });
        expect(row.deletedAt).toBeInstanceOf(Date);
        expect(await prisma.booking.findUniqueOrThrow({ where: { id: upcoming.id } })).toMatchObject({
            status: 'CANCELLED',
            cancelledById: customer.id,
            cancelReason: 'The customer deleted their account',
        });
        expect((await prisma.booking.findUniqueOrThrow({ where: { id: past.id } })).status).toBe('COMPLETED');
        expect(await prisma.media.count({ where: { ownerId: customer.id } })).toBe(0);
        expect(await prisma.refreshToken.count({ where: { userId: customer.id } })).toBe(0);

        // signed out everywhere, and the old credentials are gone
        expect(
            (
                await api()
                    .get('/api/v1/me')
                    .set(...bearer(customer))
            ).status,
        ).toBe(401);
        expect(
            (
                await api()
                    .post('/api/v1/auth/refresh')
                    .send({ refreshToken: session.body.data.refreshToken as string })
            ).status,
        ).toBe(401);
        expect((await login('mona@example.com')).status).toBe(401);

        // the review stays, anonymous
        const reviews = await api().get(`/api/v1/services/${service.id}/reviews`);
        expect(reviews.body.data[0]).toMatchObject({ comment: 'Great', author: { name: 'Deleted user' } });

        await drainJobs();
        const goodbye = sentEmails.find((e) => e.subject === 'Your account was deleted');
        expect(goodbye?.to).toBe('mona@example.com');
        const toProvider = sentEmails.filter((e) => e.to === provider.email);
        expect(toProvider.map((e) => e.subject)).toEqual(['Booking cancelled by Deleted user']);
        expect(sentEmails.some((e) => e.to.endsWith('@deleted.invalid'))).toBe(false);
        expect(await prisma.auditLog.findFirst({ where: { action: 'user.deleted' } })).toMatchObject({
            actorId: customer.id,
            details: { role: 'CUSTOMER', cancelledBookings: 1, removedImages: 1 },
        });
    });

    it('what the user wrote in provider applications is erased too', async () => {
        const admin = await makeAdmin();
        const customer = await makeCustomer({ name: 'Karim Nabil' });
        const applied = await api()
            .post('/api/v1/me/provider-application')
            .set(...bearer(customer))
            .send({ businessName: 'Karim Fitness', message: 'Certified trainer in Maadi, call 0100…' });
        await api()
            .post(`/api/v1/admin/provider-applications/${applied.body.data.id as string}/reject`)
            .set(...bearer(admin))
            .send({ reason: 'Missing license' });
        await api()
            .post('/api/v1/me/provider-application')
            .set(...bearer(customer))
            .send({ businessName: 'Karim Fitness Studio', message: 'Now with the license' });
        expect((await deleteAccount(customer)).status).toBe(204);
        const rows = await prisma.providerApplication.findMany({
            where: { userId: customer.id },
            orderBy: { createdAt: 'asc' },
        });
        expect(rows.map((a) => [a.status, a.businessName, a.message, a.decisionReason])).toEqual([
            ['REJECTED', 'Deleted user', null, 'Missing license'],
            ['REJECTED', 'Deleted user', null, 'Withdrawn: the account was deleted'],
        ]);
    });

    it('writes still in flight when the account is deleted are refused', async () => {
        const provider = await makeProvider();
        const service = await makeService(provider.id);
        const admin = await makeAdmin();
        expect((await deleteAccount(provider)).status).toBe(204);
        const actor = { id: provider.id, role: 'PROVIDER' as const };
        const file = {
            buffer: await sharp({ create: { width: 100, height: 100, channels: 3, background: '#000' } })
                .png()
                .toBuffer(),
            size: 0,
            mimetype: 'image/png',
            originalname: 'x.png',
        };
        // requests that passed authentication just before the deletion committed
        await expect(setAvatar(provider.id, file)).rejects.toMatchObject({ code: 'ACCOUNT_DISABLED' });
        await expect(updateOwnProfile(provider.id, { city: 'Cairo' })).rejects.toMatchObject({
            code: 'ACCOUNT_DISABLED',
        });
        await expect(addServiceImage(actor, service.id, file)).rejects.toMatchObject({ code: 'PROVIDER_INACTIVE' });
        await expect(addServiceImage({ id: admin.id, role: 'ADMIN' }, service.id, file)).rejects.toMatchObject({
            code: 'PROVIDER_INACTIVE',
        });
        expect(await prisma.media.count()).toBe(0);
        expect(await prisma.providerProfile.count({ where: { userId: provider.id } })).toBe(0);
    });

    it('is refused while a booking can no longer be cancelled; nothing changes', async () => {
        freezeClock(NOW);
        const provider = await makeProvider();
        const service = await makeService(provider.id, { cancellationCutoffHours: 24 });
        const customer = await makeCustomer();
        const soon = await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: new Date(NOW.getTime() + 2 * 3600_000),
            status: BookingStatus.CONFIRMED,
        });
        const res = await deleteAccount(customer);
        expect(res.status).toBe(409);
        expect(res.body.error).toMatchObject({
            code: 'BOOKINGS_CANNOT_BE_CANCELLED',
            details: { bookings: [{ id: soon.id, startAt: soon.startAt.toISOString() }] },
        });
        expect(await prisma.user.findUniqueOrThrow({ where: { id: customer.id } })).toMatchObject({
            isActive: true,
            deletedAt: null,
        });
    });

    it('providers close their appointments first; then they leave the catalog', async () => {
        const provider = await makeProvider({ name: 'Omar' }, { city: 'Cairo', contactPhone: '+20 100 000 0000' });
        const service = await makeService(provider.id);
        const customer = await makeCustomer();
        const booking = await makeBooking({ customerId: customer.id, providerId: provider.id, serviceId: service.id });

        const blocked = await deleteAccount(provider);
        expect(blocked.status).toBe(409);
        expect(blocked.body.error).toMatchObject({
            code: 'PROVIDER_HAS_UPCOMING_BOOKINGS',
            details: { upcomingBookings: 1 },
        });

        await prisma.booking.update({ where: { id: booking.id }, data: { status: BookingStatus.CANCELLED } });
        expect((await deleteAccount(provider)).status).toBe(204);
        expect((await prisma.service.findUniqueOrThrow({ where: { id: service.id } })).isActive).toBe(false);
        expect(await prisma.providerProfile.findUnique({ where: { userId: provider.id } })).toBeNull();
        expect((await api().get('/api/v1/providers')).body.data).toEqual([]);
        expect((await api().get(`/api/v1/providers/${provider.id}`)).status).toBe(404);
        // the customer's history still shows the booking
        const history = await api()
            .get('/api/v1/bookings?as=customer')
            .set(...bearer(customer));
        expect(history.body.data[0]).toMatchObject({ id: booking.id });
    });

    it("administrators can't delete themselves, nor revive a deleted account", async () => {
        const admin = await makeAdmin();
        expect((await deleteAccount(admin)).body.error.code).toBe('ADMIN_SELF_DELETE');

        const customer = await makeCustomer();
        await deleteAccount(customer);
        const revive = await api()
            .patch(`/api/v1/admin/users/${customer.id}`)
            .set(...bearer(admin))
            .send({ isActive: true });
        expect(revive.status).toBe(409);
        expect(revive.body.error.code).toBe('USER_DELETED');
        const listed = await api()
            .get(`/api/v1/admin/users/${customer.id}`)
            .set(...bearer(admin));
        expect(listed.body.data).toMatchObject({
            name: 'Deleted user',
            isActive: false,
            deletedAt: expect.any(String),
        });
    });
});

describe('data export', () => {
    it('downloads everything about the caller as JSON, without secrets', async () => {
        const provider = await makeProvider({ name: 'Omar' });
        const service = await makeService(provider.id, { name: 'Haircut' });
        const customer = await makeCustomer({ name: 'Mona', email: 'mona@example.com' });
        const past = await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: new Date('2025-03-01T10:00:00Z'),
            status: BookingStatus.COMPLETED,
            notes: 'Short on the sides',
        });
        await prisma.review.create({
            data: { bookingId: past.id, userId: customer.id, serviceId: service.id, rating: 4 },
        });
        await login('mona@example.com');

        const res = await api()
            .get('/api/v1/me/export')
            .set(...bearer(customer));
        expect(res.status).toBe(200);
        expect(res.headers['content-disposition']).toBe('attachment; filename="my-booking-data.json"');
        const data = res.body.data;
        expect(data.account).toMatchObject({ id: customer.id, email: 'mona@example.com', name: 'Mona' });
        expect(data.bookingsAsCustomer).toEqual([
            expect.objectContaining({
                id: past.id,
                service: { id: service.id, name: 'Haircut' },
                provider: { id: provider.id, name: 'Omar' },
                status: 'COMPLETED',
                notes: 'Short on the sides',
                price: 300,
            }),
        ]);
        expect(data.reviews).toEqual([expect.objectContaining({ bookingId: past.id, rating: 4 })]);
        expect(data.sessions).toHaveLength(1);
        expect(data.providerProfile).toBeNull();
        const text = JSON.stringify(data);
        expect(text).not.toMatch(/passwordHash|tokenHash|\$2[aby]\$/);

        const providerExport = await api()
            .get('/api/v1/me/export')
            .set(...bearer(provider));
        expect(providerExport.body.data.bookingsAsProvider[0]).toMatchObject({
            customer: { id: customer.id, name: 'Mona' },
        });
        expect(providerExport.body.data.services).toEqual([expect.objectContaining({ name: 'Haircut' })]);
        expect(providerExport.body.data.providerProfile).toMatchObject({ businessName: 'Omar' });
    });
});
