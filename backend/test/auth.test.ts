import jwt from 'jsonwebtoken';
import request from 'supertest';
import app from '../src/app';
import { config } from '../src/config/env';
import { clock } from '../src/core/clock';
import { prisma } from '../src/core/prisma';
import { truncateAll } from './helpers/db';
import { clearEmails, lastTokenSentTo, sentEmails } from './helpers/email';
import { bearer, DEFAULT_PASSWORD, makeCustomer } from './helpers/factories';

const realNow = clock.now;
beforeEach(async () => {
    await truncateAll();
    clearEmails();
    clock.now = realNow;
});
afterAll(() => prisma.$disconnect());

const api = () => request(app);
const SECRET_KEYS = /passwordHash|tokenHash|"password"/;

function refreshCookie(res: request.Response): string {
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const c = cookies.find((x) => x.startsWith('refresh_token='));
    if (!c) throw new Error('no refresh cookie');
    return c.split(';')[0];
}

describe('registration and email verification', () => {
    it('register → verify → login → /me', async () => {
        const email = 'Sara@Example.com ';
        const reg = await api()
            .post('/api/v1/auth/register')
            .send({ name: 'Sara', email, password: 'a long password' });
        expect(reg.status).toBe(202);

        const token = lastTokenSentTo('sara@example.com'); // email normalized
        const early = await api().post('/api/v1/auth/login').send({ email, password: 'a long password' });
        expect(early.status).toBe(403);
        expect(early.body.error.code).toBe('EMAIL_NOT_VERIFIED');

        const verify = await api().post('/api/v1/auth/verify-email').send({ token });
        expect(verify.status).toBe(200);
        const again = await api().post('/api/v1/auth/verify-email').send({ token });
        expect(again.status).toBe(400); // single use

        const login = await api().post('/api/v1/auth/login').send({ email, password: 'a long password' });
        expect(login.status).toBe(200);
        expect(login.body.data).toMatchObject({
            tokenType: 'Bearer',
            expiresIn: 900,
            user: { email: 'sara@example.com', emailVerified: true },
        });
        expect(JSON.stringify(login.body)).not.toMatch(SECRET_KEYS);
        const cookie = login.headers['set-cookie'][0];
        expect(cookie).toMatch(/HttpOnly/);
        expect(cookie).toMatch(/SameSite=Strict/);
        expect(cookie).toMatch(/Path=\/api\/v1\/auth/);

        const me = await api().get('/api/v1/me').set('Authorization', `Bearer ${login.body.data.accessToken}`);
        expect(me.status).toBe(200);
        expect(me.body.data.email).toBe('sara@example.com');
    });

    it('rejects a verified duplicate with 409 EMAIL_TAKEN', async () => {
        await makeCustomer({ email: 'taken@example.com' });
        const res = await api()
            .post('/api/v1/auth/register')
            .send({ name: 'X Y', email: 'TAKEN@example.com', password: 'a long password' });
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('EMAIL_TAKEN');
    });

    it('does not overwrite the password of an unverified account (F-26)', async () => {
        const victim = await makeCustomer({ email: 'victim@example.com', emailVerifiedAt: null });
        const res = await api()
            .post('/api/v1/auth/register')
            .send({ name: 'Attacker', email: 'victim@example.com', password: 'attacker password' });
        expect(res.status).toBe(202);
        const after = await prisma.user.findUniqueOrThrow({ where: { id: victim.id } });
        expect(after.passwordHash).toBe(victim.passwordHash);
        expect(after.name).toBe(victim.name);
    });

    it('a newer verification link invalidates the older one', async () => {
        await api()
            .post('/api/v1/auth/register')
            .send({ name: 'Nour', email: 'nour@example.com', password: 'a long password' });
        const first = lastTokenSentTo('nour@example.com');
        await api().post('/api/v1/auth/resend-verification').send({ email: 'nour@example.com' });
        const second = lastTokenSentTo('nour@example.com');
        expect((await api().post('/api/v1/auth/verify-email').send({ token: first })).status).toBe(400);
        expect((await api().post('/api/v1/auth/verify-email').send({ token: second })).status).toBe(200);
    });

    it('validates input (400 with field details)', async () => {
        const res = await api()
            .post('/api/v1/auth/register')
            .send({ name: 'A', email: 'not-an-email', password: 'short' });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
            'email',
            'name',
            'password',
        ]);
    });
});

describe('login', () => {
    it('answers identically for an unknown email and a wrong password', async () => {
        await makeCustomer({ email: 'known@example.com' });
        const unknown = await api()
            .post('/api/v1/auth/login')
            .send({ email: 'nobody@example.com', password: 'whatever1' });
        const wrong = await api()
            .post('/api/v1/auth/login')
            .send({ email: 'known@example.com', password: 'whatever1' });
        expect(unknown.status).toBe(401);
        expect(wrong.status).toBe(401);
        expect(unknown.body.error.code).toBe(wrong.body.error.code);
        expect(unknown.body.error.message).toBe(wrong.body.error.message);
    });

    it('refuses disabled accounts', async () => {
        await makeCustomer({ email: 'off@example.com', isActive: false });
        const res = await api()
            .post('/api/v1/auth/login')
            .send({ email: 'off@example.com', password: DEFAULT_PASSWORD });
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
    });
});

describe('access tokens', () => {
    it('401 without a token, with a malformed header, a bad signature, or an expired token', async () => {
        const user = await makeCustomer();
        expect((await api().get('/api/v1/me')).status).toBe(401);
        expect((await api().get('/api/v1/me').set('Authorization', 'Token abc')).status).toBe(401);
        const forged = jwt.sign({ role: 'ADMIN' }, 'not-the-secret-not-the-secret-not-the-secret', {
            subject: user.id,
        });
        expect((await api().get('/api/v1/me').set('Authorization', `Bearer ${forged}`)).status).toBe(401);
        const expired = jwt.sign({ role: user.role }, config.auth.accessSecret, {
            subject: user.id,
            issuer: 'booking-api',
            audience: 'booking-api',
            expiresIn: -10,
        });
        const res = await api().get('/api/v1/me').set('Authorization', `Bearer ${expired}`);
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    });

    it('a deactivated user is rejected immediately, even with a valid token', async () => {
        const user = await makeCustomer();
        const header = bearer(user);
        await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
        const res = await api()
            .get('/api/v1/me')
            .set(...header);
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
    });
});

describe('refresh tokens', () => {
    async function signIn() {
        const user = await makeCustomer({ email: 'r@example.com' });
        const login = await api()
            .post('/api/v1/auth/login')
            .send({ email: 'r@example.com', password: DEFAULT_PASSWORD });
        return { user, cookie: refreshCookie(login) };
    }

    it('rotates on every refresh', async () => {
        const { cookie } = await signIn();
        const r1 = await api().post('/api/v1/auth/refresh').set('Cookie', cookie);
        expect(r1.status).toBe(200);
        expect(r1.body.data.accessToken).toEqual(expect.any(String));
        const cookie2 = refreshCookie(r1);
        expect(cookie2).not.toBe(cookie);
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', cookie2)).status).toBe(200);
    });

    it('detects reuse of a rotated token and revokes the whole family', async () => {
        const { cookie } = await signIn();
        const r1 = await api().post('/api/v1/auth/refresh').set('Cookie', cookie);
        const cookie2 = refreshCookie(r1);

        const reuse = await api().post('/api/v1/auth/refresh').set('Cookie', cookie); // stolen old token
        expect(reuse.status).toBe(401);
        expect(reuse.body.error.code).toBe('REFRESH_TOKEN_REUSED');
        // the legitimate latest token is now dead too
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', cookie2)).status).toBe(401);
    });

    it('accepts the token in the body for non-browser clients', async () => {
        const { cookie } = await signIn();
        const token = decodeURIComponent(cookie.split('=')[1]);
        expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: token })).status).toBe(200);
    });

    it('logout revokes only the current session; logout-all revokes every session', async () => {
        const { user, cookie } = await signIn();
        const other = refreshCookie(
            await api().post('/api/v1/auth/login').send({ email: 'r@example.com', password: DEFAULT_PASSWORD }),
        );

        expect((await api().post('/api/v1/auth/logout').set('Cookie', cookie)).status).toBe(204);
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', cookie)).status).toBe(401);
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', other)).status).toBe(200);

        const third = refreshCookie(
            await api().post('/api/v1/auth/login').send({ email: 'r@example.com', password: DEFAULT_PASSWORD }),
        );
        expect(
            (
                await api()
                    .post('/api/v1/auth/logout-all')
                    .set(...bearer(user))
            ).status,
        ).toBe(204);
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', third)).status).toBe(401);
    });

    it('expired refresh tokens are rejected', async () => {
        const { cookie } = await signIn();
        clock.now = () => new Date(Date.now() + 31 * 86_400_000);
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', cookie)).status).toBe(401);
    });
});

describe('password reset', () => {
    it('is answered identically for unknown emails', async () => {
        const res = await api().post('/api/v1/auth/password/forgot').send({ email: 'ghost@example.com' });
        expect(res.status).toBe(202);
        expect(sentEmails).toHaveLength(0);
    });

    it('resets once, signs out every session, and the token cannot be reused', async () => {
        await makeCustomer({ email: 'p@example.com' });
        const cookie = refreshCookie(
            await api().post('/api/v1/auth/login').send({ email: 'p@example.com', password: DEFAULT_PASSWORD }),
        );

        await api().post('/api/v1/auth/password/forgot').send({ email: 'P@example.com' });
        const token = lastTokenSentTo('p@example.com');

        const reset = await api().post('/api/v1/auth/password/reset').send({ token, password: 'brand new password' });
        expect(reset.status).toBe(200);
        expect(
            (await api().post('/api/v1/auth/password/reset').send({ token, password: 'another password' })).status,
        ).toBe(400);
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', cookie)).status).toBe(401);
        expect(
            (await api().post('/api/v1/auth/login').send({ email: 'p@example.com', password: DEFAULT_PASSWORD }))
                .status,
        ).toBe(401);
        expect(
            (await api().post('/api/v1/auth/login').send({ email: 'p@example.com', password: 'brand new password' }))
                .status,
        ).toBe(200);
        expect(sentEmails.at(-1)?.subject).toBe('Your password was changed');
    });

    it('reset links expire after 30 minutes', async () => {
        await makeCustomer({ email: 'e@example.com' });
        await api().post('/api/v1/auth/password/forgot').send({ email: 'e@example.com' });
        const token = lastTokenSentTo('e@example.com');
        clock.now = () => new Date(Date.now() + 31 * 60_000);
        const res = await api().post('/api/v1/auth/password/reset').send({ token, password: 'brand new password' });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('INVALID_TOKEN');
    });

    it('change password requires the current password', async () => {
        const user = await makeCustomer({ email: 'c@example.com' });
        const bad = await api()
            .post('/api/v1/auth/password/change')
            .set(...bearer(user))
            .send({ currentPassword: 'wrong', newPassword: 'brand new password' });
        expect(bad.status).toBe(400);
        const ok = await api()
            .post('/api/v1/auth/password/change')
            .set(...bearer(user))
            .send({ currentPassword: DEFAULT_PASSWORD, newPassword: 'brand new password' });
        expect(ok.status).toBe(200);
    });
});

describe('timing (P6-2)', () => {
    it('the unknown-email path runs a bcrypt comparison with the configured cost', async () => {
        const bcrypt = await import('bcryptjs');
        const spy = jest.spyOn(bcrypt.default, 'compare');
        await api().post('/api/v1/auth/login').send({ email: 'nobody@example.com', password: 'whatever1' });
        const hashUsed = spy.mock.calls.at(-1)?.[1] as string;
        expect(bcrypt.default.getRounds(hashUsed)).toBe(config.auth.bcryptRounds);
        spy.mockRestore();
    });
});

describe('edge cases', () => {
    const login = (email: string, ua?: string) => {
        const req = api().post('/api/v1/auth/login');
        if (ua) req.set('User-Agent', ua);
        return req.send({ email, password: DEFAULT_PASSWORD });
    };

    it('a verification link works once, even when clicked twice at the same time', async () => {
        await api()
            .post('/api/v1/auth/register')
            .send({ name: 'Nour', email: 'nour@example.com', password: 'a long password' });
        const token = lastTokenSentTo('nour@example.com');
        const results = await Promise.all([
            api().post('/api/v1/auth/verify-email').send({ token }),
            api().post('/api/v1/auth/verify-email').send({ token }),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
        expect(results.find((r) => r.status === 400)?.body.error.code).toBe('INVALID_TOKEN');
    });

    it('re-sending verification does nothing for verified or disabled accounts', async () => {
        await makeCustomer({ email: 'done@example.com' });
        await makeCustomer({ email: 'off@example.com', emailVerifiedAt: null, isActive: false });
        for (const email of ['done@example.com', 'off@example.com', 'nobody@example.com']) {
            expect((await api().post('/api/v1/auth/resend-verification').send({ email })).status).toBe(202);
        }
        expect(sentEmails).toHaveLength(0);
    });

    it('refresh fails after logout, after expiry, and for a disabled account', async () => {
        const user = await makeCustomer({ email: 'r@example.com' });

        const a = refreshCookie(await login('r@example.com'));
        expect((await api().post('/api/v1/auth/logout').set('Cookie', a)).status).toBe(204);
        const afterLogout = await api().post('/api/v1/auth/refresh').set('Cookie', a);
        expect(afterLogout.status).toBe(401);
        expect(afterLogout.body.error.code).toBe('INVALID_REFRESH_TOKEN');

        const b = refreshCookie(await login('r@example.com'));
        clock.now = () => new Date(Date.now() + (config.auth.refreshTtlDays + 1) * 86_400_000);
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', b)).body.error.code).toBe(
            'INVALID_REFRESH_TOKEN',
        );
        clock.now = realNow;

        const c = refreshCookie(await login('r@example.com'));
        await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', c)).body.error.code).toBe('ACCOUNT_DISABLED');
    });

    it('two refreshes racing with one token: one wins, the other is treated as reuse', async () => {
        await makeCustomer({ email: 'race@example.com' });
        const cookie = refreshCookie(await login('race@example.com'));
        const results = await Promise.all([
            api().post('/api/v1/auth/refresh').set('Cookie', cookie),
            api().post('/api/v1/auth/refresh').set('Cookie', cookie),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
        expect(results.find((r) => r.status === 401)?.body.error.code).toBe('REFRESH_TOKEN_REUSED');
    });

    it('logout without a session is a no-op; the user agent is recorded on the session', async () => {
        expect((await api().post('/api/v1/auth/logout')).status).toBe(204);
        const user = await makeCustomer({ email: 'ua@example.com' });
        await login('ua@example.com', 'BookingApp/1.0 (Android)');
        const session = await prisma.refreshToken.findFirstOrThrow({ where: { userId: user.id } });
        expect(session.userAgent).toBe('BookingApp/1.0 (Android)');
    });

    it('resetting the password of an unverified account also verifies it', async () => {
        const user = await makeCustomer({ email: 'unverified@example.com', emailVerifiedAt: null });
        await api().post('/api/v1/auth/password/forgot').send({ email: 'unverified@example.com' });
        const token = lastTokenSentTo('unverified@example.com');
        const res = await api().post('/api/v1/auth/password/reset').send({ token, password: 'a brand new password' });
        expect(res.status).toBe(200);
        expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerifiedAt).not.toBeNull();
    });
});
