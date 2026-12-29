import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { bookingEmail, bookingNotice } from '../src/email/templates';
import { formatWhen, localeFromAcceptLanguage } from '../src/i18n/locale';
import { sendReminders } from '../src/jobs/scheduled';
import { truncateAll } from './helpers/db';
import { clearEmails, lastTokenSentTo, sentEmails } from './helpers/email';
import { bearer, DEFAULT_PASSWORD, makeAdmin, makeCustomer } from './helpers/factories';
import { drainJobs } from './helpers/jobs';
import { bookingScenario, freezeClock, mondayCairo, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    clearEmails();
});
afterEach(() => restoreClock());
afterAll(() => prisma.$disconnect());

const api = () => request(app);
type Who = { id: string; role: 'CUSTOMER' | 'PROVIDER' | 'ADMIN' };
const feed = (user: Who) =>
    api()
        .get('/api/v1/me/notifications')
        .set(...bearer(user));

describe('language selection', () => {
    it.each([
        [undefined, 'en'],
        ['', 'en'],
        ['ar', 'ar'],
        ['ar-EG,ar;q=0.9,en;q=0.8', 'ar'],
        ['en-US,en;q=0.9,ar;q=0.8', 'en'],
        ['fr-FR,fr;q=0.9,ar;q=0.5', 'ar'],
        ['en;q=0.2, ar;q=0.8', 'ar'],
        ['ar;q=0, en', 'en'],
        ['de, fr', 'en'],
        ['*', 'en'],
    ])('Accept-Language %p → %s', (header, expected) => {
        expect(localeFromAcceptLanguage(header)).toBe(expected);
    });

    it('registration takes the language from the form, else from the browser', async () => {
        const register = (email: string, extra: object = {}, header?: string) => {
            const req = api().post('/api/v1/auth/register');
            if (header) void req.set('Accept-Language', header);
            return req.send({ name: 'Mona Adel', email, password: 'a long password', ...extra });
        };
        await register('ar@example.com', {}, 'ar-EG,ar;q=0.9,en;q=0.8');
        await register('en@example.com', { locale: 'en' }, 'ar-EG');
        await register('default@example.com');
        const locales = await prisma.user.findMany({
            select: { email: true, locale: true },
            orderBy: { email: 'asc' },
        });
        expect(locales).toEqual([
            { email: 'ar@example.com', locale: 'ar' },
            { email: 'default@example.com', locale: 'en' },
            { email: 'en@example.com', locale: 'en' },
        ]);
        expect((await register('x@example.com', { locale: 'fr' })).status).toBe(400);

        const arabic = sentEmails.find((e) => e.to === 'ar@example.com');
        expect(arabic?.subject).toBe('تأكيد بريدك الإلكتروني');
        expect(arabic?.html).toContain('<html lang="ar" dir="rtl">');
        expect(arabic?.html).toContain('text-align:right');
        expect(arabic?.text).toContain('مرحبًا Mona Adel،');
        expect(lastTokenSentTo('ar@example.com')).toMatch(/^[\w-]{20,}$/);
        expect(sentEmails.find((e) => e.to === 'en@example.com')?.html).toContain('<html lang="en" dir="ltr">');
    });

    it('users switch their language in the profile', async () => {
        const user = await makeCustomer();
        const me = await api()
            .get('/api/v1/me')
            .set(...bearer(user));
        expect(me.body.data.locale).toBe('en');
        const res = await api()
            .patch('/api/v1/me')
            .set(...bearer(user))
            .send({ locale: 'ar' });
        expect(res.body.data.locale).toBe('ar');
        expect(
            (
                await api()
                    .patch('/api/v1/me')
                    .set(...bearer(user))
                    .send({ locale: 'fr' })
            ).status,
        ).toBe(400);

        await api().post('/api/v1/auth/password/forgot').send({ email: user.email });
        expect(sentEmails.at(-1)).toMatchObject({ to: user.email, subject: 'إعادة تعيين كلمة المرور' });
    });
});

describe('Arabic messages', () => {
    it('each party gets booking emails and in-app notices in their own language', async () => {
        freezeClock();
        const world = await bookingScenario({ name: 'كشف أسنان' });
        await prisma.user.update({ where: { id: world.provider.id }, data: { locale: 'ar' } });
        const res = await api()
            .post('/api/v1/bookings')
            .set(...bearer(world.customer))
            .send({ serviceId: world.service.id, startAt: mondayCairo('10:00'), notes: 'أول زيارة' });
        expect(res.status).toBe(201);
        await drainJobs();

        const toProvider = sentEmails.find((e) => e.to === world.provider.email);
        expect(toProvider?.subject).toBe('طلب حجز جديد: كشف أسنان');
        expect(toProvider?.text).toContain('طلب Mona خدمة كشف أسنان يوم الاثنين 7 يناير 2030، 10:00 (Africa/Cairo).');
        expect(toProvider?.text).toContain('ملاحظات: أول زيارة');
        expect(toProvider?.text).toContain('عرض الحجز: http');
        expect(toProvider?.html).toContain('dir="rtl"');

        const toCustomer = sentEmails.find((e) => e.to === world.customer.email);
        expect(toCustomer?.subject).toBe('Booking request sent: كشف أسنان');
        expect(toCustomer?.text).toContain('Monday 7 January 2030, 10:00 (Africa/Cairo)');

        const providerFeed = await feed(world.provider);
        expect(providerFeed.body.data[0]).toMatchObject({
            title: 'طلب حجز جديد: كشف أسنان',
            body: 'طلب Mona خدمة كشف أسنان يوم الاثنين 7 يناير 2030، 10:00 (Africa/Cairo). ملاحظات: أول زيارة أكّد الطلب أو ارفضه من جدولك.',
        });
        expect((await feed(world.customer)).body.data[0].title).toBe('Booking request sent: كشف أسنان');
    });

    it('reminders and cancellations follow the recipient language', async () => {
        freezeClock(new Date('2030-01-06T12:00:00Z'));
        const world = await bookingScenario();
        await prisma.user.update({ where: { id: world.customer.id }, data: { locale: 'ar' } });
        await prisma.booking.create({
            data: {
                customerId: world.customer.id,
                providerId: world.provider.id,
                serviceId: world.service.id,
                startAt: new Date(mondayCairo('10:00')),
                endAt: new Date(mondayCairo('10:30')),
                blockedUntil: new Date(mondayCairo('10:30')),
                status: 'CONFIRMED',
                priceAmount: 400,
                currency: 'EGP',
            },
        });
        expect(await sendReminders()).toBe(1);
        await drainJobs();
        expect(sentEmails.map((e) => e.subject)).toEqual([
            'تذكير: Consultation يوم الاثنين 7 يناير 2030، 10:00 (Africa/Cairo)',
        ]);
    });

    it('a deleted counterpart is named in the reader language', () => {
        const ctx = {
            bookingId: 'b1',
            serviceName: 'Haircut',
            startAt: new Date('2030-01-07T08:00:00Z'),
            timezone: 'Africa/Cairo',
            customerName: 'Deleted user',
            customerDeleted: true,
            providerName: 'Omar',
            reason: 'The customer deleted their account',
        };
        expect(bookingNotice('provider.cancelled-by-customer', ctx, 'ar')).toEqual({
            title: 'ألغى مستخدم محذوف الحجز',
            body: 'ألغى مستخدم محذوف حجز خدمة Haircut يوم الاثنين 7 يناير 2030، 10:00 (Africa/Cairo). أصبح الموعد متاحًا من جديد. السبب: The customer deleted their account',
        });
        expect(bookingNotice('provider.cancelled-by-customer', ctx, 'en').title).toBe(
            'Booking cancelled by Deleted user',
        );
    });

    it('user-supplied text stays escaped in Arabic emails', () => {
        const email = bookingEmail(
            'customer.declined',
            { email: 'a@example.com', name: '<b>Mona</b>', locale: 'ar' },
            {
                bookingId: 'b1',
                serviceName: '<script>x</script>',
                startAt: new Date('2030-01-07T08:00:00Z'),
                timezone: 'Africa/Cairo',
                customerName: 'Mona',
                providerName: 'Omar & Co',
                reason: '<img src=x>',
            },
        );
        expect(email.html).not.toContain('<script>');
        expect(email.html).not.toContain('<img');
        expect(email.html).not.toContain('<b>Mona</b>');
        expect(email.html).toContain('Omar &amp; Co');
        expect(email.html).toContain('السبب: &lt;img src=x&gt;');
    });

    it('provider application decisions are sent in the applicant language', async () => {
        const admin = await makeAdmin();
        const applicant = await makeCustomer({ locale: 'ar' });
        const applied = await api()
            .post('/api/v1/me/provider-application')
            .set(...bearer(applicant))
            .send({ businessName: 'Studio' });
        await api()
            .post(`/api/v1/admin/provider-applications/${applied.body.data.id as string}/reject`)
            .set(...bearer(admin))
            .send({ reason: 'أضف رقم الترخيص' });
        await drainJobs();
        expect(sentEmails[0]).toMatchObject({ to: applicant.email, subject: 'طلبك لتصبح مقدّم خدمة' });
        expect(sentEmails[0]?.text).toContain('السبب: أضف رقم الترخيص');
        const notices = await feed(applicant);
        expect(notices.body.data[0]).toMatchObject({
            title: 'لم تتم الموافقة على طلبك لتصبح مقدّم خدمة',
            body: 'السبب: أضف رقم الترخيص. يمكنك التقديم مرة أخرى بتفاصيل أكثر.',
        });
    });

    it('account emails follow the account language', async () => {
        const user = await makeCustomer({ locale: 'ar', email: 'nour@example.com', name: 'Nour' });
        await api()
            .post('/api/v1/me/email')
            .set(...bearer(user))
            .send({ newEmail: 'nour.new@example.com', password: DEFAULT_PASSWORD });
        expect(sentEmails.map((e) => [e.to, e.subject])).toEqual([
            ['nour.new@example.com', 'تأكيد بريدك الإلكتروني الجديد'],
            ['nour@example.com', 'طلب تغيير بريدك الإلكتروني'],
        ]);
        await api()
            .post('/api/v1/auth/email-change/confirm')
            .send({ token: lastTokenSentTo('nour.new@example.com') });
        expect(sentEmails.at(-1)).toMatchObject({ to: 'nour@example.com', subject: 'تم تغيير بريدك الإلكتروني' });
        expect(sentEmails.at(-1)?.text).toContain('n***@example.com');
    });

    it('dates use Arabic names with Western digits', () => {
        const at = new Date('2030-03-15T18:05:00Z');
        expect(formatWhen(at, 'Africa/Cairo', 'ar')).toBe('الجمعة 15 مارس 2030، 20:05 (Africa/Cairo)');
        expect(formatWhen(at, 'Africa/Cairo', 'en')).toBe('Friday 15 March 2030, 20:05 (Africa/Cairo)');
    });
});
