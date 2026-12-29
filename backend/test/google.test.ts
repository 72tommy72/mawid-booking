import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { totpCode, totpStep } from '../src/core/totp';
import { GoogleTokenVerifier, setGoogleVerifier } from '../src/modules/auth/google';
import { truncateAll } from './helpers/db';
import { clearEmails, lastTokenSentTo, sentEmails } from './helpers/email';
import { bearer, DEFAULT_PASSWORD, makeCustomer } from './helpers/factories';
import { freezeClock, NOW, restoreClock } from './helpers/scenario';

const CLIENT_ID = 'web-client-123.apps.googleusercontent.com';
const api = () => request(app);

function keyPair(kid: string) {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = publicKey.export({ format: 'jwk' }) as { n: string; e: string; kty: string };
    return { kid, privateKey, jwk: { ...jwk, kid, alg: 'RS256', use: 'sig' } };
}
const current = keyPair('google-key-1');
let published = [current];
let jwksCalls = 0;
const fakeFetch = (() => {
    jwksCalls++;
    return Promise.resolve(
        Response.json(
            { keys: published.map((k) => k.jwk) },
            { headers: { 'Cache-Control': 'public, max-age=21600, must-revalidate' } },
        ),
    );
}) as unknown as typeof fetch;

function idToken(claims: Record<string, unknown> = {}, opts: { key?: KeyObject; kid?: string } = {}) {
    const iat = Math.floor(NOW.getTime() / 1000);
    return jwt.sign(
        {
            iss: 'https://accounts.google.com',
            aud: CLIENT_ID,
            sub: '109876543210987654321',
            email: 'Mona.Adel@gmail.com',
            email_verified: true,
            name: 'Mona Adel',
            iat,
            exp: iat + 3600,
            ...claims,
        },
        opts.key ?? current.privateKey,
        { algorithm: 'RS256', keyid: opts.kid ?? current.kid },
    );
}

const google = (token: string, headers: Record<string, string> = {}) =>
    api().post('/api/v1/auth/google').set(headers).send({ idToken: token });

beforeEach(async () => {
    await truncateAll();
    freezeClock();
    published = [current];
    jwksCalls = 0;
    setGoogleVerifier(
        new GoogleTokenVerifier({
            clientIds: [CLIENT_ID, 'android-client'],
            fetch: fakeFetch,
            now: () => NOW.getTime(),
        }),
    );
});
afterAll(async () => {
    setGoogleVerifier(undefined);
    restoreClock();
    await prisma.$disconnect();
});

describe('Sign in with Google', () => {
    it('creates an account on the first sign-in and signs in to it afterwards', async () => {
        const first = await google(idToken(), { 'Accept-Language': 'ar-EG,ar;q=0.9' });
        expect(first.status).toBe(200);
        expect(first.body.data).toMatchObject({
            isNewUser: true,
            tokenType: 'Bearer',
            user: {
                email: 'mona.adel@gmail.com',
                name: 'Mona Adel',
                emailVerified: true,
                googleLinked: true,
                locale: 'ar',
            },
        });
        expect(first.headers['set-cookie'][0]).toMatch(/^refresh_token=/);
        const again = await google(idToken());
        expect(again.body.data.isNewUser).toBe(false);
        expect(again.body.data.user.id).toBe(first.body.data.user.id);
        expect(jwksCalls).toBe(1); // keys cached per Cache-Control

        // a Google account has no usable password
        const login = await api()
            .post('/api/v1/auth/login')
            .send({ email: 'mona.adel@gmail.com', password: DEFAULT_PASSWORD });
        expect(login.status).toBe(401);
    });

    it('links an existing verified account with the same email, keeping its password', async () => {
        const user = await makeCustomer({ email: 'mona.adel@gmail.com' });
        const res = await google(idToken());
        expect(res.body.data).toMatchObject({ isNewUser: false, user: { id: user.id, googleLinked: true } });
        const login = await api()
            .post('/api/v1/auth/login')
            .send({ email: 'mona.adel@gmail.com', password: DEFAULT_PASSWORD });
        expect(login.status).toBe(200);
    });

    it('takes over an unverified registration of the address (its password stops working)', async () => {
        const squatter = await makeCustomer({ email: 'mona.adel@gmail.com', emailVerifiedAt: null });
        await prisma.refreshToken.create({
            data: { userId: squatter.id, tokenHash: 'x'.repeat(64), familyId: 'f', expiresAt: new Date('2031-01-01') },
        });
        const res = await google(idToken());
        expect(res.status).toBe(200);
        expect(res.body.data.user).toMatchObject({ id: squatter.id, emailVerified: true });
        const old = await api()
            .post('/api/v1/auth/login')
            .send({ email: 'mona.adel@gmail.com', password: DEFAULT_PASSWORD });
        expect(old.status).toBe(401);
        const tokens = await prisma.refreshToken.findMany({ where: { userId: squatter.id, revokedAt: null } });
        expect(tokens).toHaveLength(1); // only the new Google session
    });

    it('refuses bad tokens, unverified emails, other audiences and disabled accounts', async () => {
        const other = keyPair('google-key-1');
        expect((await google(idToken({}, { key: other.privateKey }))).body.error.code).toBe('INVALID_GOOGLE_TOKEN');
        expect((await google(idToken({ aud: 'someone-else' }))).body.error.code).toBe('INVALID_GOOGLE_TOKEN');
        expect((await google(idToken({ iss: 'https://evil.example' }))).body.error.code).toBe('INVALID_GOOGLE_TOKEN');
        const iat = Math.floor(NOW.getTime() / 1000) - 7200;
        expect((await google(idToken({ iat, exp: iat + 3600 }))).body.error.code).toBe('INVALID_GOOGLE_TOKEN');
        expect((await google(idToken({ email_verified: false }))).body.error.code).toBe('GOOGLE_EMAIL_NOT_VERIFIED');
        expect((await google(idToken({ aud: 'android-client' }))).status).toBe(200); // any of our client ids
        const hs = jwt.sign({ sub: '1', email: 'a@b.c' }, 'secret-secret-secret-secret-secret', {
            algorithm: 'HS256',
            keyid: current.kid,
        });
        expect((await google(hs.padEnd(120, 'x'))).body.error.code).toBe('INVALID_GOOGLE_TOKEN');

        const disabled = await makeCustomer({ email: 'off@gmail.com', isActive: false });
        const res = await google(idToken({ sub: '222', email: disabled.email }));
        expect(res.status).toBe(403);
    });

    it('fetches Google keys again when they rotate (not more than once a minute)', async () => {
        await google(idToken());
        const next = keyPair('google-key-2');
        published = [current, next];
        const unknownKid = await google(idToken({}, { key: next.privateKey, kid: next.kid }));
        // the verifier refreshed less than a minute ago: the new key is not trusted yet
        expect(unknownKid.status).toBe(401);
        setGoogleVerifier(
            new GoogleTokenVerifier({
                clientIds: [CLIENT_ID],
                fetch: fakeFetch,
                now: () => NOW.getTime() + 61_000,
            }),
        );
        const later = await google(idToken({}, { key: next.privateKey, kid: next.kid }));
        expect(later.status).toBe(200);

        const failing = new GoogleTokenVerifier({
            clientIds: [CLIENT_ID],
            fetch: () => Promise.resolve(new Response('down', { status: 503 })),
        });
        setGoogleVerifier(failing);
        expect((await google(idToken())).body.error.code).toBe('GOOGLE_UNAVAILABLE');
        setGoogleVerifier(null);
        expect((await google(idToken())).body.error.code).toBe('GOOGLE_SIGNIN_DISABLED');
    });

    it('two-factor still applies', async () => {
        const user = await makeCustomer({ email: 'mona.adel@gmail.com' });
        const auth = bearer(user);
        const setup = await api()
            .post('/api/v1/me/2fa/setup')
            .set(...auth)
            .send({ password: DEFAULT_PASSWORD });
        await api()
            .post('/api/v1/me/2fa/enable')
            .set(...auth)
            .send({ code: totpCode(setup.body.data.secret as string, totpStep(NOW)) });
        const res = await google(idToken());
        expect(res.body.data).toMatchObject({ twoFactorRequired: true });
        expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('links from settings and unlinks with the password', async () => {
        const user = await makeCustomer({ email: 'work@company.com' });
        const noPassword = await api()
            .post('/api/v1/me/google')
            .set(...bearer(user))
            .send({ idToken: idToken(), password: 'wrong' });
        expect(noPassword.body.error.code).toBe('INVALID_CURRENT_PASSWORD');
        clearEmails();
        const link = await api()
            .post('/api/v1/me/google')
            .set(...bearer(user))
            .send({ idToken: idToken(), password: DEFAULT_PASSWORD });
        expect(link.body.data.googleLinked).toBe(true);
        expect(sentEmails.map((e) => e.subject)).toEqual(['A Google account was linked']);
        const signedIn = await google(idToken());
        expect(signedIn.body.data.user.id).toBe(user.id); // matched by Google id, not email

        const someoneElse = await makeCustomer();
        const taken = await api()
            .post('/api/v1/me/google')
            .set(...bearer(someoneElse))
            .send({ idToken: idToken(), password: DEFAULT_PASSWORD });
        expect(taken.body.error.code).toBe('GOOGLE_ACCOUNT_IN_USE');

        const wrong = await api()
            .delete('/api/v1/me/google')
            .set(...bearer(user))
            .send({ password: 'wrong' });
        expect(wrong.status).toBe(400);
        const unlink = await api()
            .delete('/api/v1/me/google')
            .set(...bearer(user))
            .send({ password: DEFAULT_PASSWORD });
        expect(unlink.status).toBe(204);
        expect(
            (
                await api()
                    .delete('/api/v1/me/google')
                    .set(...bearer(user))
                    .send({ password: DEFAULT_PASSWORD })
            ).body.error.code,
        ).toBe('GOOGLE_NOT_LINKED');

        // a password reset removes a link someone else may have added
        await prisma.user.update({ where: { id: user.id }, data: { googleSubject: '109876543210987654321' } });
        await api().post('/api/v1/auth/password/forgot').send({ email: 'work@company.com' });
        await api()
            .post('/api/v1/auth/password/reset')
            .send({ token: lastTokenSentTo('work@company.com'), password: 'a brand new password' });
        expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).googleSubject).toBeNull();

        // the email of a linked account belongs to another Google account
        await prisma.user.update({ where: { id: user.id }, data: { googleSubject: 'another-google-id' } });
        const mismatch = await google(idToken({ email: 'work@company.com' }));
        expect(mismatch.body.error.code).toBe('GOOGLE_ACCOUNT_MISMATCH');
    });
});
