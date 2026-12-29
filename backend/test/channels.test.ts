import { generateKeyPairSync } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { Locale, type User } from '../src/generated/prisma/client';
import { handlers } from '../src/jobs/handlers';
import { FcmPush, sentPushes, setPushSender } from '../src/messaging/push';
import { sentTexts, setTextSender, toE164, TwilioSender, type TextSender } from '../src/messaging/sms';
import { truncateAll } from './helpers/db';
import { clearEmails, sentEmails } from './helpers/email';
import { bearer, makeCustomer } from './helpers/factories';
import { drainJobs } from './helpers/jobs';
import { bookingScenario, freezeClock, mondayCairo, NOW, restoreClock } from './helpers/scenario';

const api = () => request(app);
let now = NOW;
const advance = (seconds: number) => {
    now = new Date(now.getTime() + seconds * 1000);
    freezeClock(now);
};

beforeEach(async () => {
    await truncateAll();
    clearEmails();
    sentTexts.length = 0;
    sentPushes.length = 0;
    now = NOW;
    freezeClock(now);
});
afterEach(() => {
    setTextSender(undefined);
    setPushSender(undefined);
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

/** The code in the last SMS to `to` (after the outbox ran). */
async function lastCode(to: string): Promise<string> {
    await drainJobs();
    const sms = [...sentTexts].reverse().find((t) => t.to === to);
    const code = /\b(\d{6})\b/.exec(sms?.body ?? '')?.[1];
    if (!code) throw new Error(`no code sent to ${to}`);
    return code;
}

async function confirmPhone(user: User, phone: string) {
    const start = await api()
        .post('/api/v1/me/phone/verification')
        .set(...bearer(user))
        .send({ phone });
    expect(start.status).toBe(202);
    const verify = await api()
        .post('/api/v1/me/phone/verify')
        .set(...bearer(user))
        .send({ code: await lastCode(start.body.data.phone as string) });
    expect(verify.status).toBe(200);
    return verify.body.data as { phone: string; phoneVerified: boolean };
}

describe('phone numbers confirmed by SMS', () => {
    it('normalizes the number, sends a code, and confirms it', async () => {
        const user = await makeCustomer({ phone: null, locale: Locale.ar });
        const missing = await api()
            .post('/api/v1/me/phone/verification')
            .set(...bearer(user))
            .send({});
        expect(missing.body.error.code).toBe('PHONE_MISSING');
        const invalid = await api()
            .post('/api/v1/me/phone/verification')
            .set(...bearer(user))
            .send({ phone: '+0 12 3' });
        expect(invalid.body.error.code).toBe('INVALID_PHONE');

        const start = await api()
            .post('/api/v1/me/phone/verification')
            .set(...bearer(user))
            .send({ phone: '0100 123 4567' });
        expect(start.status).toBe(202);
        expect(start.body.data).toEqual({ phone: '+201001234567', expiresIn: 600, resendAfter: 60 });
        await drainJobs();
        expect(sentTexts.at(-1)).toMatchObject({ channel: 'sms', to: '+201001234567' });
        expect(sentTexts.at(-1)?.body).toContain('رمز التأكيد');
        const stored = await prisma.phoneVerification.findFirstOrThrow({ where: { userId: user.id } });
        expect(stored.codeHash).not.toContain(/\d{6}/.exec(sentTexts.at(-1)!.body)![0]);

        const tooSoon = await api()
            .post('/api/v1/me/phone/verification')
            .set(...bearer(user))
            .send({ phone: '0100 123 4567' });
        expect(tooSoon.status).toBe(429);
        expect(tooSoon.body.error).toMatchObject({ code: 'RESEND_TOO_SOON', details: { retryAfter: 60 } });

        const code = await lastCode('+201001234567');
        const wrong = await api()
            .post('/api/v1/me/phone/verify')
            .set(...bearer(user))
            .send({ code: code === '000000' ? '111111' : '000000' });
        expect(wrong.status).toBe(400);
        expect(wrong.body.error).toMatchObject({ code: 'INVALID_CODE', details: { attemptsLeft: 4 } });

        const ok = await api()
            .post('/api/v1/me/phone/verify')
            .set(...bearer(user))
            .send({ code });
        expect(ok.status).toBe(200);
        expect(ok.body.data).toMatchObject({ phone: '+201001234567', phoneVerified: true });
        const reuse = await api()
            .post('/api/v1/me/phone/verify')
            .set(...bearer(user))
            .send({ code });
        expect(reuse.body.error.code).toBe('CODE_EXPIRED');

        advance(61);
        const again = await api()
            .post('/api/v1/me/phone/verification')
            .set(...bearer(user))
            .send({});
        expect(again.body.error.code).toBe('PHONE_ALREADY_VERIFIED');

        // a new number on the profile must be confirmed again
        const changed = await api()
            .patch('/api/v1/me')
            .set(...bearer(user))
            .send({ phone: '+20 111 222 3333' });
        expect(changed.body.data.phoneVerified).toBe(false);
        const same = await api()
            .patch('/api/v1/me')
            .set(...bearer(user))
            .send({ name: 'Renamed' });
        expect(same.body.data.phoneVerified).toBe(false);
    });

    it('limits attempts and codes, and expires codes', async () => {
        const user = await makeCustomer({ phone: '+201001234567' });
        await api()
            .post('/api/v1/me/phone/verification')
            .set(...bearer(user))
            .send({});
        const code = await lastCode('+201001234567');
        const wrongCode = code === '000000' ? '111111' : '000000';
        for (let i = 0; i < 5; i++) {
            await api()
                .post('/api/v1/me/phone/verify')
                .set(...bearer(user))
                .send({ code: wrongCode });
        }
        const locked = await api()
            .post('/api/v1/me/phone/verify')
            .set(...bearer(user))
            .send({ code });
        expect(locked.body.error.code).toBe('CODE_EXPIRED');

        for (let i = 0; i < 4; i++) {
            advance(61);
            const res = await api()
                .post('/api/v1/me/phone/verification')
                .set(...bearer(user))
                .send({});
            expect(res.status).toBe(202);
        }
        advance(61);
        const tooMany = await api()
            .post('/api/v1/me/phone/verification')
            .set(...bearer(user))
            .send({});
        expect(tooMany.body.error.code).toBe('TOO_MANY_CODES');

        advance(3600);
        await api()
            .post('/api/v1/me/phone/verification')
            .set(...bearer(user))
            .send({});
        const fresh = await lastCode('+201001234567');
        advance(601);
        const expired = await api()
            .post('/api/v1/me/phone/verify')
            .set(...bearer(user))
            .send({ code: fresh });
        expect(expired.body.error.code).toBe('CODE_EXPIRED');
    });

    it('one number gets at most a code a minute and 5 an hour, whatever the account', async () => {
        const victim = '+201009998877';
        const accounts = await Promise.all(
            Array.from({ length: 7 }, (_, i) => makeCustomer({ email: `flood${i}@example.com` })),
        );
        const ask = (user: User) =>
            api()
                .post('/api/v1/me/phone/verification')
                .set(...bearer(user))
                .send({ phone: victim });
        expect((await ask(accounts[0])).status).toBe(202);
        const tooSoon = await ask(accounts[1]);
        expect(tooSoon.status).toBe(429);
        expect(tooSoon.body.error.code).toBe('RESEND_TOO_SOON');
        for (const user of accounts.slice(1, 5)) {
            advance(61);
            expect((await ask(user)).status).toBe(202);
        }
        advance(61);
        const capped = await ask(accounts[5]);
        expect(capped.status).toBe(429);
        expect(capped.body.error.code).toBe('TOO_MANY_CODES');
        // parallel requests from fresh accounts cannot slip past the cap either
        advance(3600);
        const burst = await Promise.all(accounts.map((u) => ask(u)));
        expect(burst.filter((r) => r.status === 202)).toHaveLength(1);
        await drainJobs();
        expect(sentTexts.filter((t) => t.to === victim)).toHaveLength(6);
    });

    it('the code never sits in the outbox in clear text', async () => {
        const user = await makeCustomer({ phone: '+201001234567' });
        await api()
            .post('/api/v1/me/phone/verification')
            .set(...bearer(user))
            .send({});
        const job = await prisma.job.findFirstOrThrow({ where: { name: 'text.send' } });
        const payload = job.payload as { to: string; body?: string; sealedBody?: string };
        expect(payload.to).toBe('+201001234567');
        expect(payload.body).toBeUndefined();
        expect(payload.sealedBody).toMatch(/^v1\./);
        const code = await lastCode('+201001234567');
        expect(JSON.stringify(payload)).not.toContain(code);

        // sealed with another key (rotated): dropped, not retried forever
        sentTexts.length = 0;
        await expect(
            handlers['text.send']({ channel: 'sms', to: '+20', sealedBody: 'v1.AAAA.BBBB.CCCC' }),
        ).resolves.toBeUndefined();
        expect(sentTexts).toHaveLength(0);
    });

    it('parallel guesses are limited to 5', async () => {
        const user = await makeCustomer({ phone: '+201001234567' });
        await api()
            .post('/api/v1/me/phone/verification')
            .set(...bearer(user))
            .send({});
        const code = await lastCode('+201001234567');
        const wrong = code === '000000' ? '111111' : '000000';
        const results = await Promise.all(
            Array.from({ length: 15 }, () =>
                api()
                    .post('/api/v1/me/phone/verify')
                    .set(...bearer(user))
                    .send({ code: wrong }),
            ),
        );
        const codes = results.map((r) => r.body.error.code as string);
        expect(codes.filter((c) => c === 'INVALID_CODE')).toHaveLength(5);
        expect(codes.filter((c) => c === 'CODE_EXPIRED')).toHaveLength(10);
    });

    it('is unavailable when the server sends no SMS', async () => {
        const none: TextSender = { name: 'none', channels: new Set(), send: () => Promise.resolve() };
        setTextSender(none);
        const user = await makeCustomer({ phone: '+201001234567' });
        const res = await api()
            .post('/api/v1/me/phone/verification')
            .set(...bearer(user))
            .send({});
        expect(res.body.error.code).toBe('SMS_UNAVAILABLE');
    });

    it('normalizes phone numbers to E.164', () => {
        expect(toE164('01001234567')).toBe('+201001234567');
        expect(toE164('00966 50 123 4567')).toBe('+966501234567');
        expect(toE164('+1 (415) 555-0100')).toBe('+14155550100');
        expect(toE164('201001234567')).toBe('+201001234567');
        expect(toE164('12')).toBeNull();
    });
});

describe('notification channels', () => {
    it('defaults to email and push; SMS and WhatsApp need a confirmed phone', async () => {
        const user = await makeCustomer({ phone: '+201001234567' });
        const prefs = await api()
            .get('/api/v1/me/notification-preferences')
            .set(...bearer(user));
        expect(prefs.status).toBe(200);
        expect(prefs.body.data.available).toEqual({ email: true, push: true, sms: false, whatsapp: false });
        expect(prefs.body.data.categories).toEqual([
            { category: 'BOOKING_UPDATES', email: true, push: true, sms: false, whatsapp: false },
            { category: 'REMINDERS', email: true, push: true, sms: false, whatsapp: false },
            { category: 'ACTIVITY', email: true, push: true, sms: false, whatsapp: false },
        ]);
        const early = await api()
            .put('/api/v1/me/notification-preferences')
            .set(...bearer(user))
            .send({ categories: [{ category: 'REMINDERS', sms: true }] });
        expect(early.body.error.code).toBe('PHONE_NOT_VERIFIED');

        await confirmPhone(user, '+201001234567');
        const later = await api()
            .put('/api/v1/me/notification-preferences')
            .set(...bearer(user))
            .send({ categories: [{ category: 'REMINDERS', sms: true, whatsapp: true, email: false }] });
        expect(later.status).toBe(200);
        expect(later.body.data.available).toEqual({ email: true, push: true, sms: true, whatsapp: true });
        expect(later.body.data.categories[1]).toEqual({
            category: 'REMINDERS',
            email: false,
            push: true,
            sms: true,
            whatsapp: true,
        });

        const smsOnly: TextSender = { name: 'twilio', channels: new Set(['sms']), send: () => Promise.resolve() };
        setTextSender(smsOnly);
        const noWhatsapp = await api()
            .put('/api/v1/me/notification-preferences')
            .set(...bearer(user))
            .send({ categories: [{ category: 'ACTIVITY', whatsapp: true }] });
        expect(noWhatsapp.body.error.code).toBe('CHANNEL_UNAVAILABLE');
    });

    it('booking messages go out on the chosen channels, once', async () => {
        const { provider, service, customer } = await bookingScenario({ autoConfirm: false });
        await confirmPhone(provider, '+201000000001');
        await api()
            .put('/api/v1/me/notification-preferences')
            .set(...bearer(provider))
            .send({ categories: [{ category: 'BOOKING_UPDATES', email: false, sms: true, whatsapp: true }] });
        const device = await api()
            .post('/api/v1/me/devices')
            .set(...bearer(provider))
            .send({ token: 'fcm-token-provider-phone-0001', platform: 'ANDROID' });
        expect(device.status).toBe(200);
        sentTexts.length = 0;
        clearEmails();

        const booked = await api()
            .post('/api/v1/bookings')
            .set(...bearer(customer))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        expect(booked.status).toBe(201);
        await drainJobs();

        expect(sentEmails.filter((e) => e.to === provider.email)).toHaveLength(0);
        expect(sentEmails.filter((e) => e.to === customer.email)).toHaveLength(1);
        expect(sentTexts.map((t) => t.channel).sort()).toEqual(['sms', 'whatsapp']);
        expect(sentTexts[0].to).toBe('+201000000001');
        expect(sentTexts[0].body).toContain('New booking request: Consultation');
        const providerPush = sentPushes.find((p) => p.tokens.includes('fcm-token-provider-phone-0001'));
        expect(providerPush?.message).toMatchObject({
            title: 'New booking request: Consultation',
            data: { type: 'booking.provider.new-request', bookingId: booked.body.data.id },
        });

        // a job that runs again delivers nothing twice
        const pushes = sentPushes.length;
        const job = await prisma.job.findFirstOrThrow({ where: { name: 'booking.notify' } });
        await handlers['booking.notify'](job.payload as never);
        await drainJobs();
        expect(sentPushes).toHaveLength(pushes);
        expect(sentTexts).toHaveLength(2);
    });
});

describe('push devices', () => {
    it('registers, lists, moves between accounts, forgets rejected tokens, and removes', async () => {
        const mona = await makeCustomer();
        const sara = await makeCustomer();
        const register = (user: User, token: string) =>
            api()
                .post('/api/v1/me/devices')
                .set(...bearer(user))
                .send({ token, platform: 'IOS' });
        const first = await register(mona, 'invalid-token-uninstalled-app');
        await register(mona, 'valid-token-of-monas-phone-01');
        expect(first.body.data).toMatchObject({ platform: 'IOS' });
        const list = await api()
            .get('/api/v1/me/devices')
            .set(...bearer(mona));
        expect(list.body.data).toHaveLength(2);

        await handlers['push.send']({ userId: mona.id, title: 'Hi', body: 'There', data: {} });
        expect(sentPushes.at(-1)?.tokens.sort()).toEqual([
            'invalid-token-uninstalled-app',
            'valid-token-of-monas-phone-01',
        ]);
        expect(await prisma.deviceToken.count({ where: { userId: mona.id } })).toBe(1);

        // Sara signs in on Mona's old phone
        await register(sara, 'valid-token-of-monas-phone-01');
        expect(await prisma.deviceToken.count({ where: { userId: mona.id } })).toBe(0);
        await handlers['push.send']({ userId: mona.id, title: 'Hi', body: 'There', data: {} });
        expect(sentPushes).toHaveLength(1);

        const saraDevice = await prisma.deviceToken.findFirstOrThrow({ where: { userId: sara.id } });
        expect(
            (
                await api()
                    .delete(`/api/v1/me/devices/${saraDevice.id}`)
                    .set(...bearer(mona))
            ).status,
        ).toBe(404);
        expect(
            (
                await api()
                    .delete(`/api/v1/me/devices/${saraDevice.id}`)
                    .set(...bearer(sara))
            ).status,
        ).toBe(204);
        const short = await api()
            .post('/api/v1/me/devices')
            .set(...bearer(sara))
            .send({ token: 'short', platform: 'WEB' });
        expect(short.status).toBe(400);
    });
});

describe('messaging drivers', () => {
    it('Twilio: SMS from a number or a Messaging Service, WhatsApp with its prefix', async () => {
        const calls: { url: string; init: RequestInit }[] = [];
        let status = 201;
        const fetchImpl = ((url: string, init: RequestInit) => {
            calls.push({ url, init });
            return Promise.resolve(new Response('{"code":21211,"message":"Invalid To"}', { status }));
        }) as typeof fetch;
        const twilio = new TwilioSender({
            accountSid: 'AC123',
            authToken: 'secret-token-123456',
            smsFrom: 'MG999',
            whatsappFrom: '+14155238886',
            fetch: fetchImpl,
        });
        expect([...twilio.channels]).toEqual(['sms', 'whatsapp']);
        await twilio.send({ channel: 'sms', to: '+201001234567', body: 'Hello' });
        await twilio.send({ channel: 'whatsapp', to: '+201001234567', body: 'مرحبًا' });
        expect(calls[0].url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json');
        expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(
            `Basic ${Buffer.from('AC123:secret-token-123456').toString('base64')}`,
        );
        const sms = new URLSearchParams(calls[0].init.body as string);
        expect(Object.fromEntries(sms)).toEqual({ Body: 'Hello', To: '+201001234567', MessagingServiceSid: 'MG999' });
        const wa = new URLSearchParams(calls[1].init.body as string);
        expect(Object.fromEntries(wa)).toEqual({
            Body: 'مرحبًا',
            To: 'whatsapp:+201001234567',
            From: 'whatsapp:+14155238886',
        });

        status = 400;
        await expect(twilio.send({ channel: 'sms', to: '+20', body: 'x' })).rejects.toMatchObject({
            name: 'PermanentDeliveryError',
        });
        // the job gives up on a permanent error instead of retrying
        setTextSender(twilio);
        await expect(handlers['text.send']({ channel: 'sms', to: '+20', body: 'x' })).resolves.toBeUndefined();
        status = 503;
        await expect(handlers['text.send']({ channel: 'sms', to: '+20', body: 'x' })).rejects.toThrow('503');

        const smsOnly = new TwilioSender({
            accountSid: 'AC1',
            authToken: 'x'.repeat(16),
            smsFrom: '+15550001111',
            fetch: fetchImpl,
        });
        await expect(smsOnly.send({ channel: 'whatsapp', to: '+1', body: 'x' })).rejects.toThrow('not configured');
        const waOnly = new TwilioSender({
            accountSid: 'AC1',
            authToken: 'x'.repeat(16),
            whatsappFrom: '+15550001111',
            fetch: fetchImpl,
        });
        await expect(waOnly.send({ channel: 'sms', to: '+1', body: 'x' })).rejects.toThrow('not configured');
    });

    it('FCM: a service-account token (cached), one message per device, rejected tokens reported', async () => {
        const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
        const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
        const calls: { url: string; init: RequestInit }[] = [];
        let failAll = false;
        const fetchImpl = ((url: string, init: RequestInit) => {
            calls.push({ url, init });
            if (url === 'https://oauth2.googleapis.com/token') {
                return Promise.resolve(Response.json({ access_token: 'ya29.token', expires_in: 3600 }));
            }
            const token = (JSON.parse(init.body as string) as { message: { token: string } }).message.token;
            if (failAll || token === 'flaky') {
                return Promise.resolve(new Response('{"error":{"status":"INTERNAL"}}', { status: 500 }));
            }
            if (token === 'gone') {
                return Promise.resolve(
                    new Response('{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}', {
                        status: 404,
                    }),
                );
            }
            return Promise.resolve(Response.json({ name: 'projects/p/messages/1' }));
        }) as typeof fetch;
        let clockMs = Date.UTC(2030, 0, 1);
        const fcm = new FcmPush({
            projectId: 'booking-app',
            clientEmail: 'push@booking-app.iam.gserviceaccount.com',
            privateKey: pem,
            fetch: fetchImpl,
            now: () => clockMs,
        });
        const result = await fcm.send(['alive', 'gone'], { title: 'T', body: 'B', data: { bookingId: '1' } });
        expect(result.invalidTokens).toEqual(['gone']);
        const auth = calls[0];
        const assertion = new URLSearchParams(auth.init.body as string).get('assertion')!;
        const claims = jwt.verify(assertion, publicKey.export({ type: 'spki', format: 'pem' }), {
            algorithms: ['RS256'],
            ignoreExpiration: true,
        }) as Record<string, unknown>;
        expect(claims).toMatchObject({
            iss: 'push@booking-app.iam.gserviceaccount.com',
            scope: 'https://www.googleapis.com/auth/firebase.messaging',
            aud: 'https://oauth2.googleapis.com/token',
        });
        const send = calls.find((c) => c.url.includes('messages:send'))!;
        expect(send.url).toBe('https://fcm.googleapis.com/v1/projects/booking-app/messages:send');
        expect((send.init.headers as Record<string, string>).Authorization).toBe('Bearer ya29.token');
        expect(JSON.parse(send.init.body as string)).toMatchObject({
            message: { notification: { title: 'T', body: 'B' }, data: { bookingId: '1' } },
        });

        await fcm.send(['alive'], { title: 'T', body: 'B' });
        expect(calls.filter((c) => c.url.includes('oauth2'))).toHaveLength(1); // cached
        clockMs += 3600_000;
        await fcm.send(['alive'], { title: 'T', body: 'B' });
        expect(calls.filter((c) => c.url.includes('oauth2'))).toHaveLength(2); // renewed

        // one failing device doesn't fail (and resend to) the others; all failing is retried
        await expect(fcm.send(['alive', 'flaky'], { title: 'T', body: 'B' })).resolves.toEqual({ invalidTokens: [] });
        failAll = true;
        await expect(fcm.send(['alive'], { title: 'T', body: 'B' })).rejects.toThrow('FCM failed');
    });
});
