import request from 'supertest';
import app from '../src/app';
import { config } from '../src/config/env';
import { clock } from '../src/core/clock';
import { decryptSecret, encryptSecret } from '../src/core/crypto';
import { prisma } from '../src/core/prisma';
import { base32Decode, base32Encode, totpCode, totpStep, verifyTotp } from '../src/core/totp';
import { type User } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { clearEmails, sentEmails } from './helpers/email';
import { bearer, DEFAULT_PASSWORD, makeAdmin, makeCustomer } from './helpers/factories';
import { drainJobs } from './helpers/jobs';

const START = new Date('2030-01-06T12:00:00Z');
let now = START;
const realNow = clock.now;
const advance = (seconds: number) => {
    now = new Date(now.getTime() + seconds * 1000);
};
const security = config.security as { twoFactorRequiredForAdmins: boolean };

beforeEach(async () => {
    await truncateAll();
    clearEmails();
    now = START;
    clock.now = () => new Date(now);
    security.twoFactorRequiredForAdmins = false;
});
afterAll(async () => {
    clock.now = realNow;
    await prisma.$disconnect();
});

const api = () => request(app);
const codeNow = (secret: string) => totpCode(secret, totpStep(now));

function refreshCookie(res: request.Response): string {
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const c = cookies.find((x) => x.startsWith('refresh_token='));
    if (!c) throw new Error('no refresh cookie');
    return c.split(';')[0];
}

async function signIn(user: User, userAgent = 'jest') {
    const res = await api()
        .post('/api/v1/auth/login')
        .set('User-Agent', userAgent)
        .send({ email: user.email, password: DEFAULT_PASSWORD });
    return res;
}

/** Signs in, sets up and enables 2FA through the API; returns the secret, the codes and the session. */
async function enableTwoFactor(user: User) {
    const login = await signIn(user);
    const auth: [string, string] = ['Authorization', `Bearer ${login.body.data.accessToken}`];
    const setup = await api()
        .post('/api/v1/me/2fa/setup')
        .set(...auth)
        .send({ password: DEFAULT_PASSWORD });
    expect(setup.status).toBe(200);
    const secret = setup.body.data.secret as string;
    const enable = await api()
        .post('/api/v1/me/2fa/enable')
        .set(...auth)
        .send({ code: codeNow(secret) });
    expect(enable.status).toBe(200);
    advance(30); // the next code is a new step
    return { secret, recoveryCodes: enable.body.data.recoveryCodes as string[], auth, cookie: refreshCookie(login) };
}

describe('TOTP primitives', () => {
    it('matches the RFC 6238 SHA-1 test vectors and round-trips base32', () => {
        const secret = base32Encode(Buffer.from('12345678901234567890'));
        expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
        expect(base32Decode(secret).toString()).toBe('12345678901234567890');
        const vectors: [number, string][] = [
            [59, '287082'],
            [1111111109, '081804'],
            [1111111111, '050471'],
            [1234567890, '005924'],
            [2000000000, '279037'],
            [20000000000, '353130'],
        ];
        for (const [t, code] of vectors) expect(totpCode(secret, totpStep(new Date(t * 1000)))).toBe(code);
        expect(() => base32Decode('not base32!')).toThrow();
    });

    it('accepts one step of clock drift, refuses older steps, replays and malformed codes', () => {
        const secret = base32Encode(Buffer.from('12345678901234567890'));
        const at = new Date(1_900_000_000_000);
        const step = totpStep(at);
        expect(verifyTotp(secret, totpCode(secret, step - 1), at)).toBe(step - 1);
        expect(verifyTotp(secret, totpCode(secret, step + 1), at)).toBe(step + 1);
        expect(verifyTotp(secret, totpCode(secret, step - 2), at)).toBeNull();
        expect(verifyTotp(secret, totpCode(secret, step), at, step)).toBeNull(); // already used
        expect(verifyTotp(secret, totpCode(secret, step + 1), at, step)).toBe(step + 1);
        expect(verifyTotp(secret, '12345', at)).toBeNull();
        expect(verifyTotp(secret, 'abcdef', at)).toBeNull();
    });

    it('encrypts secrets at rest and detects tampering', () => {
        const stored = encryptSecret('JBSWY3DPEHPK3PXP');
        expect(stored).toMatch(/^v1\./);
        expect(stored).not.toContain('JBSWY3DPEHPK3PXP');
        expect(encryptSecret('JBSWY3DPEHPK3PXP')).not.toBe(stored); // random IV
        expect(decryptSecret(stored)).toBe('JBSWY3DPEHPK3PXP');
        const parts = stored.split('.');
        parts[3] = Buffer.from('tampered').toString('base64url');
        expect(() => decryptSecret(parts.join('.'))).toThrow();
        expect(() => decryptSecret('v2.a.b.c')).toThrow('Unsupported');
    });
});

describe('setting up two-factor authentication', () => {
    it('setup needs the password, enable needs a valid code; then other sessions are signed out', async () => {
        const user = await makeCustomer();
        const other = await signIn(user, 'other-device');
        const login = await signIn(user, 'this-device');
        const auth: [string, string] = ['Authorization', `Bearer ${login.body.data.accessToken}`];

        const wrongPassword = await api()
            .post('/api/v1/me/2fa/setup')
            .set(...auth)
            .send({ password: 'nope' });
        expect(wrongPassword.status).toBe(400);
        expect(wrongPassword.body.error.code).toBe('INVALID_CURRENT_PASSWORD');

        const notStarted = await api()
            .post('/api/v1/me/2fa/enable')
            .set(...auth)
            .send({ code: '123456' });
        expect(notStarted.status).toBe(409);
        expect(notStarted.body.error.code).toBe('TWO_FACTOR_SETUP_NOT_STARTED');

        const setup = await api()
            .post('/api/v1/me/2fa/setup')
            .set(...auth)
            .send({ password: DEFAULT_PASSWORD });
        expect(setup.status).toBe(200);
        const { secret, otpauthUrl } = setup.body.data as { secret: string; otpauthUrl: string };
        expect(secret).toMatch(/^[A-Z2-7]{32}$/);
        expect(otpauthUrl).toContain(`otpauth://totp/Booking%20System%3A${encodeURIComponent(user.email)}`);
        expect(otpauthUrl).toContain(`secret=${secret}`);

        const pending = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
        expect(pending.totpPendingSecret).not.toContain(secret); // encrypted
        expect(pending.twoFactorEnabledAt).toBeNull();

        const status = await api()
            .get('/api/v1/me/2fa')
            .set(...auth);
        expect(status.body.data).toMatchObject({ enabled: false, pendingSetup: true, required: false });

        const wrong = await api()
            .post('/api/v1/me/2fa/enable')
            .set(...auth)
            .send({ code: '000000' });
        expect(wrong.status).toBe(400);
        expect(wrong.body.error.code).toBe('INVALID_TWO_FACTOR_CODE');

        const enable = await api()
            .post('/api/v1/me/2fa/enable')
            .set(...auth)
            .send({ code: codeNow(secret) });
        expect(enable.status).toBe(200);
        const codes = enable.body.data.recoveryCodes as string[];
        expect(codes).toHaveLength(10);
        expect(new Set(codes).size).toBe(10);
        for (const c of codes) expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{2}$/);
        const stored = await prisma.twoFactorRecoveryCode.findMany({ where: { userId: user.id } });
        expect(stored.map((s) => s.codeHash)).not.toContain(codes[0]);

        // this session continues, the other device is out
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', refreshCookie(login))).status).toBe(200);
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', refreshCookie(other))).status).toBe(401);

        const me = await api()
            .get('/api/v1/me')
            .set(...auth);
        expect(me.body.data.twoFactorEnabled).toBe(true);
        const after = await api()
            .get('/api/v1/me/2fa')
            .set(...auth);
        expect(after.body.data).toMatchObject({ enabled: true, recoveryCodesLeft: 10, pendingSetup: false });
        expect(sentEmails.at(-1)).toMatchObject({ to: user.email, subject: 'Two-factor authentication is on' });

        const again = await api()
            .post('/api/v1/me/2fa/setup')
            .set(...auth)
            .send({ password: DEFAULT_PASSWORD });
        expect(again.status).toBe(409);
        expect(again.body.error.code).toBe('TWO_FACTOR_ALREADY_ENABLED');
        const reEnable = await api()
            .post('/api/v1/me/2fa/enable')
            .set(...auth)
            .send({ code: codeNow(secret) });
        expect(reEnable.status).toBe(409);
    });

    it('rejects malformed codes at validation', async () => {
        const user = await makeCustomer();
        const res = await api()
            .post('/api/v1/me/2fa/enable')
            .set(...bearer(user))
            .send({ code: '12ab56' });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
});

describe('signing in with two-factor authentication', () => {
    it('the password alone gives a challenge; the app code completes the sign-in, once', async () => {
        const user = await makeCustomer();
        const { secret } = await enableTwoFactor(user);

        const login = await signIn(user);
        expect(login.status).toBe(200);
        expect(login.body.data).toMatchObject({ twoFactorRequired: true, expiresIn: 300 });
        expect(login.body.data.accessToken).toBeUndefined();
        expect(login.headers['set-cookie']).toBeUndefined();

        const code = codeNow(secret);
        const done = await api()
            .post('/api/v1/auth/login/2fa')
            .send({ challengeToken: login.body.data.challengeToken, code });
        expect(done.status).toBe(200);
        expect(done.body.data.user.twoFactorEnabled).toBe(true);
        expect(refreshCookie(done)).toMatch(/^refresh_token=/);

        // the challenge is spent, and the same code cannot be used again
        const reuse = await api()
            .post('/api/v1/auth/login/2fa')
            .send({ challengeToken: login.body.data.challengeToken, code });
        expect(reuse.status).toBe(401);
        expect(reuse.body.error.code).toBe('INVALID_CHALLENGE');
        const second = await signIn(user);
        const replay = await api()
            .post('/api/v1/auth/login/2fa')
            .send({ challengeToken: second.body.data.challengeToken, code });
        expect(replay.status).toBe(401);
        expect(replay.body.error.code).toBe('INVALID_TWO_FACTOR_CODE');
    });

    it('a challenge dies after 5 wrong codes or 5 minutes', async () => {
        const user = await makeCustomer();
        const { secret } = await enableTwoFactor(user);
        const login = await signIn(user);
        const challengeToken = login.body.data.challengeToken as string;
        for (let i = 0; i < 5; i++) {
            const res = await api().post('/api/v1/auth/login/2fa').send({ challengeToken, code: '000000' });
            expect(res.body.error.code).toBe('INVALID_TWO_FACTOR_CODE');
        }
        const locked = await api()
            .post('/api/v1/auth/login/2fa')
            .send({ challengeToken, code: codeNow(secret) });
        expect(locked.status).toBe(401);
        expect(locked.body.error.code).toBe('INVALID_CHALLENGE');

        const fresh = await signIn(user);
        advance(301);
        const expired = await api()
            .post('/api/v1/auth/login/2fa')
            .send({ challengeToken: fresh.body.data.challengeToken, code: codeNow(secret) });
        expect(expired.body.error.code).toBe('INVALID_CHALLENGE');
        const unknown = await api()
            .post('/api/v1/auth/login/2fa')
            .send({ challengeToken: 'x'.repeat(43), code: codeNow(secret) });
        expect(unknown.body.error.code).toBe('INVALID_CHALLENGE');
    });

    it('parallel guesses against one challenge are limited to 5 too', async () => {
        const user = await makeCustomer();
        const { secret } = await enableTwoFactor(user);
        const login = await signIn(user);
        const challengeToken = login.body.data.challengeToken as string;
        const wrong = codeNow(secret) === '000000' ? '111111' : '000000';
        const results = await Promise.all(
            Array.from({ length: 20 }, () =>
                api().post('/api/v1/auth/login/2fa').send({ challengeToken, code: wrong }),
            ),
        );
        const codes = results.map((r) => r.body.error.code as string);
        expect(codes.filter((c) => c === 'INVALID_TWO_FACTOR_CODE')).toHaveLength(5);
        expect(codes.filter((c) => c === 'INVALID_CHALLENGE')).toHaveLength(15);
    });

    it('a recovery code works once and the owner is told how many are left', async () => {
        const user = await makeCustomer();
        const { recoveryCodes } = await enableTwoFactor(user);
        clearEmails();
        const first = await signIn(user);
        const done = await api()
            .post('/api/v1/auth/login/2fa')
            .send({ challengeToken: first.body.data.challengeToken, code: recoveryCodes[0].toUpperCase() });
        expect(done.status).toBe(200);
        const notice = sentEmails.find((e) => e.subject === 'A recovery code was used');
        expect(notice?.text).toContain('9 codes are left');

        const second = await signIn(user);
        const reuse = await api()
            .post('/api/v1/auth/login/2fa')
            .send({ challengeToken: second.body.data.challengeToken, code: recoveryCodes[0] });
        expect(reuse.body.error.code).toBe('INVALID_TWO_FACTOR_CODE');
        const status = await api().get('/api/v1/me/2fa').set('Authorization', `Bearer ${done.body.data.accessToken}`);
        expect(status.body.data.recoveryCodesLeft).toBe(9);
    });

    it('a secret that no longer decrypts (key changed) answers a clear error', async () => {
        const user = await makeCustomer();
        await enableTwoFactor(user);
        await prisma.user.update({
            where: { id: user.id },
            data: { totpSecret: encryptSecret('x').replace('v1.', 'v1.A') },
        });
        const login = await signIn(user);
        const res = await api()
            .post('/api/v1/auth/login/2fa')
            .send({ challengeToken: login.body.data.challengeToken, code: '123456' });
        expect(res.status).toBe(503);
        expect(res.body.error.code).toBe('TWO_FACTOR_UNAVAILABLE');
    });

    it('a disabled account cannot finish the second step', async () => {
        const user = await makeCustomer();
        const { secret } = await enableTwoFactor(user);
        const login = await signIn(user);
        await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
        const res = await api()
            .post('/api/v1/auth/login/2fa')
            .send({ challengeToken: login.body.data.challengeToken, code: codeNow(secret) });
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
    });
});

describe('managing two-factor authentication', () => {
    it('new recovery codes replace the old ones; disabling needs password and code', async () => {
        const user = await makeCustomer();
        const { secret, recoveryCodes, auth } = await enableTwoFactor(user);

        const badCode = await api()
            .post('/api/v1/me/2fa/recovery-codes')
            .set(...auth)
            .send({ password: DEFAULT_PASSWORD, code: '000000' });
        expect(badCode.status).toBe(401);
        const regen = await api()
            .post('/api/v1/me/2fa/recovery-codes')
            .set(...auth)
            .send({ password: DEFAULT_PASSWORD, code: codeNow(secret) });
        expect(regen.status).toBe(200);
        const fresh = regen.body.data.recoveryCodes as string[];
        expect(fresh).toHaveLength(10);
        expect(fresh).not.toContain(recoveryCodes[1]);
        const old = await signIn(user);
        const oldCode = await api()
            .post('/api/v1/auth/login/2fa')
            .send({ challengeToken: old.body.data.challengeToken, code: recoveryCodes[1] });
        expect(oldCode.body.error.code).toBe('INVALID_TWO_FACTOR_CODE');

        const badPassword = await api()
            .post('/api/v1/me/2fa/disable')
            .set(...auth)
            .send({ password: 'wrong', code: fresh[0] });
        expect(badPassword.status).toBe(400);
        clearEmails();
        const disable = await api()
            .post('/api/v1/me/2fa/disable')
            .set(...auth)
            .send({ password: DEFAULT_PASSWORD, code: fresh[0] });
        expect(disable.status).toBe(204);
        expect(sentEmails.at(-1)?.subject).toBe('Two-factor authentication was turned off');
        const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
        expect(row).toMatchObject({ twoFactorEnabledAt: null, totpSecret: null, totpLastStep: null });
        expect(await prisma.twoFactorRecoveryCode.count({ where: { userId: user.id } })).toBe(0);

        const plain = await signIn(user);
        expect(plain.body.data.accessToken).toBeDefined();
        const offAgain = await api()
            .post('/api/v1/me/2fa/disable')
            .set(...auth)
            .send({ password: DEFAULT_PASSWORD, code: '123456' });
        expect(offAgain.status).toBe(409);
        const regenOff = await api()
            .post('/api/v1/me/2fa/recovery-codes')
            .set(...auth)
            .send({ password: DEFAULT_PASSWORD, code: '123456' });
        expect(regenOff.status).toBe(409);
    });

    it('administrators must set it up before using the API, and cannot turn it off', async () => {
        security.twoFactorRequiredForAdmins = true;
        const admin = await makeAdmin();
        const blocked = await api()
            .get('/api/v1/admin/users')
            .set(...bearer(admin));
        expect(blocked.status).toBe(403);
        expect(blocked.body.error.code).toBe('TWO_FACTOR_SETUP_REQUIRED');
        expect(
            (
                await api()
                    .get('/api/v1/me')
                    .set(...bearer(admin))
            ).status,
        ).toBe(200);
        const status = await api()
            .get('/api/v1/me/2fa')
            .set(...bearer(admin));
        expect(status.body.data.required).toBe(true);

        const { secret, auth } = await enableTwoFactor(admin);
        expect(
            (
                await api()
                    .get('/api/v1/admin/users')
                    .set(...auth)
            ).status,
        ).toBe(200);
        const disable = await api()
            .post('/api/v1/me/2fa/disable')
            .set(...auth)
            .send({ password: DEFAULT_PASSWORD, code: codeNow(secret) });
        expect(disable.status).toBe(403);
        expect(disable.body.error.code).toBe('TWO_FACTOR_REQUIRED');

        // customers are never forced
        const customer = await makeCustomer();
        expect(
            (
                await api()
                    .get('/api/v1/bookings')
                    .set(...bearer(customer))
            ).status,
        ).toBe(200);
    });

    it('an administrator can reset a locked-out user: audited, signed out, emailed', async () => {
        const admin = await makeAdmin();
        const user = await makeCustomer();
        const { cookie } = await enableTwoFactor(user);

        const noReason = await api()
            .post(`/api/v1/admin/users/${user.id}/reset-2fa`)
            .set(...bearer(admin))
            .send({});
        expect(noReason.status).toBe(400);
        const reset = await api()
            .post(`/api/v1/admin/users/${user.id}/reset-2fa`)
            .set(...bearer(admin))
            .send({ reason: 'ID checked on a video call' });
        expect(reset.status).toBe(200);
        expect(reset.body.data.twoFactorEnabled).toBe(false);
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', cookie)).status).toBe(401);
        const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: 'user.two_factor_reset' } });
        expect(entry).toMatchObject({ actorId: admin.id, targetId: user.id });
        expect(entry.details).toMatchObject({ reason: 'ID checked on a video call', revokedSessions: 1 });
        clearEmails();
        await drainJobs();
        expect(sentEmails.map((e) => e.subject)).toContain('An administrator reset your two-factor authentication');

        const again = await api()
            .post(`/api/v1/admin/users/${user.id}/reset-2fa`)
            .set(...bearer(admin))
            .send({ reason: 'twice' });
        expect(again.status).toBe(409);
        const self = await api()
            .post(`/api/v1/admin/users/${admin.id}/reset-2fa`)
            .set(...bearer(admin))
            .send({ reason: 'myself' });
        expect(self.status).toBe(403);
        const missing = await api()
            .post('/api/v1/admin/users/00000000-0000-4000-8000-000000000000/reset-2fa')
            .set(...bearer(admin))
            .send({ reason: 'nobody' });
        expect(missing.status).toBe(404);
        const asCustomer = await api()
            .post(`/api/v1/admin/users/${user.id}/reset-2fa`)
            .set(...bearer(user))
            .send({ reason: 'nope' });
        expect(asCustomer.status).toBe(403);
    });

    it('deleting the account erases the two-factor secrets', async () => {
        const user = await makeCustomer();
        const { auth } = await enableTwoFactor(user);
        const res = await api()
            .post('/api/v1/me/delete')
            .set(...auth)
            .send({ password: DEFAULT_PASSWORD });
        expect(res.status).toBe(204);
        const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
        expect(row).toMatchObject({ twoFactorEnabledAt: null, totpSecret: null, totpPendingSecret: null });
        expect(await prisma.twoFactorRecoveryCode.count({ where: { userId: user.id } })).toBe(0);
    });
});

describe('sessions', () => {
    it('lists each signed-in device once, marks this one, and signs one out', async () => {
        const user = await makeCustomer();
        const phone = await signIn(user, 'Phone');
        advance(60);
        const laptop = await signIn(user, 'Laptop');
        advance(60);
        // a refresh rotates the token but stays the same session
        const refreshed = await api()
            .post('/api/v1/auth/refresh')
            .set('Cookie', refreshCookie(phone))
            .set('User-Agent', 'Phone');
        expect(refreshed.status).toBe(200);
        const auth: [string, string] = ['Authorization', `Bearer ${laptop.body.data.accessToken}`];

        const list = await api()
            .get('/api/v1/me/sessions')
            .set(...auth);
        expect(list.status).toBe(200);
        const sessions = list.body.data as {
            id: string;
            userAgent: string;
            current: boolean;
            signedInAt: string;
            lastActiveAt: string;
        }[];
        expect(sessions).toHaveLength(2);
        const [first, second] = sessions;
        expect(first).toMatchObject({ userAgent: 'Phone', current: false });
        expect(first.signedInAt).toBe(START.toISOString());
        expect(first.lastActiveAt).toBe(new Date(START.getTime() + 120_000).toISOString());
        expect(second).toMatchObject({ userAgent: 'Laptop', current: true });

        const revoke = await api()
            .delete(`/api/v1/me/sessions/${first.id}`)
            .set(...auth);
        expect(revoke.status).toBe(204);
        expect((await api().post('/api/v1/auth/refresh').set('Cookie', refreshCookie(refreshed))).status).toBe(401);
        expect(
            (
                await api()
                    .get('/api/v1/me/sessions')
                    .set(...auth)
            ).body.data,
        ).toHaveLength(1);

        const unknown = await api()
            .delete(`/api/v1/me/sessions/${first.id}`)
            .set(...auth);
        expect(unknown.status).toBe(404);
        const someoneElse = await makeCustomer();
        const foreign = await api()
            .delete(`/api/v1/me/sessions/${second.id}`)
            .set(...bearer(someoneElse));
        expect(foreign.status).toBe(404);
    });
});
