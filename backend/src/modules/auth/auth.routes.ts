import type { CookieOptions, Request, Response } from 'express';
import { z } from 'zod';
import { localeFromAcceptLanguage, zLocale } from '../../i18n/locale';
import { config } from '../../config/env';
import { createRouter } from '../../core/http';
import { authLimiter, perEmailLimiter } from '../../core/rate-limit';
import {
    ChangePasswordBody,
    EmailBody,
    LoginBody,
    MessageSchema,
    RefreshBody,
    RegisterBody,
    ResetPasswordBody,
    SessionSchema,
    TokenBody,
    TwoFactorChallengeSchema,
} from './auth.schemas';
import { SecondFactorBody } from './two-factor.service';
import * as auth from './auth.service';
import * as account from '../users/account.service';
import { ConfirmEmailChangeBody } from '../users/account.service';

export const REFRESH_COOKIE = 'refresh_token';
const COOKIE_PATH = '/api/v1/auth';

function cookieOptions(expires?: Date): CookieOptions {
    return { httpOnly: true, secure: config.isProduction, sameSite: 'strict', path: COOKIE_PATH, expires };
}

/** The refresh token travels in an httpOnly cookie; the body carries only the access token. */
function sendSession(res: Response, session: auth.Session) {
    res.cookie(REFRESH_COOKIE, session.refreshToken, cookieOptions(session.refreshExpiresAt));
    const { refreshToken: _r, refreshExpiresAt: _e, ...body } = session;
    return body;
}

function refreshTokenFrom(req: Request, body?: { refreshToken?: string }) {
    return (req.cookies?.[REFRESH_COOKIE] as string | undefined) ?? body?.refreshToken;
}

const r = createRouter('/api/v1/auth', ['Auth']);

r.post('/register', {
    middleware: [authLimiter],
    summary: 'Create an account',
    description:
        'Sends a verification email. Re-registering an unverified email re-sends the link without changing anything.',
    request: { body: RegisterBody },
    status: 202,
    response: MessageSchema,
    errors: [409, 429],
    handler: async ({ body, req }) => {
        await auth.register({
            ...body,
            locale: body.locale ?? localeFromAcceptLanguage(req.headers['accept-language']),
        });
        return { message: 'Check your inbox to verify your email address' };
    },
});

r.post('/verify-email', {
    middleware: [authLimiter],
    summary: 'Verify an email address with the token from the email link',
    request: { body: TokenBody },
    response: MessageSchema,
    errors: [429],
    handler: async ({ body }) => {
        await auth.verifyEmail(body.token);
        return { message: 'Email verified. You can now sign in.' };
    },
});

r.post('/resend-verification', {
    middleware: [authLimiter, perEmailLimiter],
    summary: 'Re-send the verification email',
    description: 'Always answers 202 so it cannot be used to discover accounts.',
    request: { body: EmailBody },
    status: 202,
    response: MessageSchema,
    errors: [429],
    handler: async ({ body }) => {
        await auth.resendVerification(body.email);
        return { message: 'If the account exists and is not verified, a new link was sent' };
    },
});

r.post('/login', {
    middleware: [authLimiter, perEmailLimiter],
    summary: 'Sign in',
    description:
        'Returns a short-lived access token and sets the refresh token as an httpOnly cookie. For an account with ' +
        'two-factor authentication the answer is a challenge instead (`twoFactorRequired: true`): send its ' +
        '`challengeToken` with the code from the authenticator app (or a recovery code) to POST /auth/login/2fa.',
    request: { body: LoginBody },
    response: z.union([SessionSchema, TwoFactorChallengeSchema]),
    errors: [401, 403, 429],
    handler: async ({ body, req, res }) => {
        const result = await auth.login(body, req.get('user-agent'));
        return 'twoFactorRequired' in result ? result : sendSession(res, result);
    },
});

r.post('/login/2fa', {
    middleware: [authLimiter],
    summary: 'Finish signing in with the second factor',
    description:
        'The challenge from POST /auth/login and a 6-digit code from the authenticator app, or one of the recovery ' +
        'codes (each works once; the owner is emailed when one is used). After 5 wrong codes, or 5 minutes, sign in again.',
    request: { body: SecondFactorBody },
    response: SessionSchema,
    errors: [401, 403, 429],
    handler: async ({ body, req, res }) =>
        sendSession(res, await auth.completeTwoFactorLogin(body, req.get('user-agent'))),
});

const GoogleBody = z.object({
    idToken: z.string().min(100).max(4096).meta({ description: 'The ID token (credential) from Sign in with Google' }),
    locale: zLocale.optional().meta({ description: 'For a new account; default: from Accept-Language' }),
});

r.post('/google', {
    middleware: [authLimiter],
    summary: 'Sign in (or sign up) with Google',
    description:
        'Send the ID token from Google Identity Services (web) or the Google Sign-In SDK (Android, iOS). An account ' +
        'with the same verified email is linked; otherwise one is created (`isNewUser: true`). Accounts with ' +
        'two-factor authentication get the same challenge as POST /auth/login. 422 GOOGLE_SIGNIN_DISABLED when the ' +
        'server has no GOOGLE_CLIENT_IDS.',
    request: { body: GoogleBody },
    response: z.union([SessionSchema.extend({ isNewUser: z.boolean() }), TwoFactorChallengeSchema]),
    errors: [401, 403, 409, 422, 429],
    handler: async ({ body, req, res }) => {
        const result = await auth.googleSignIn(
            { idToken: body.idToken, locale: body.locale ?? localeFromAcceptLanguage(req.headers['accept-language']) },
            req.get('user-agent'),
        );
        if ('twoFactorRequired' in result) return result;
        const { isNewUser, ...session } = result;
        return { ...sendSession(res, session), isNewUser };
    },
});

r.post('/refresh', {
    summary: 'Rotate the refresh token and get a new access token',
    description:
        'Reads the refresh token from the cookie (or `refreshToken` in the body). Reusing an old token revokes the session family.',
    request: { body: RefreshBody },
    response: SessionSchema,
    errors: [401],
    handler: async ({ body, req, res }) => {
        try {
            return sendSession(res, await auth.refresh(refreshTokenFrom(req, body), req.get('user-agent')));
        } catch (e) {
            res.clearCookie(REFRESH_COOKIE, cookieOptions());
            throw e;
        }
    },
});

r.post('/logout', {
    summary: 'Sign out of this session',
    request: { body: RefreshBody },
    status: 204,
    handler: async ({ body, req, res }) => {
        await auth.logout(refreshTokenFrom(req, body));
        res.clearCookie(REFRESH_COOKIE, cookieOptions());
    },
});

r.post('/logout-all', {
    summary: 'Sign out of every session',
    auth: 'required',
    status: 204,
    handler: async ({ user, res }) => {
        await auth.logoutAll(user.id);
        res.clearCookie(REFRESH_COOKIE, cookieOptions());
    },
});

r.post('/password/forgot', {
    middleware: [authLimiter, perEmailLimiter],
    summary: 'Request a password reset email',
    description: 'Always answers 202 so it cannot be used to discover accounts.',
    request: { body: EmailBody },
    status: 202,
    response: MessageSchema,
    errors: [429],
    handler: async ({ body }) => {
        await auth.forgotPassword(body.email);
        return { message: 'If an account exists for this email, a reset link was sent' };
    },
});

r.post('/password/reset', {
    middleware: [authLimiter],
    summary: 'Set a new password with the token from the reset email',
    description: 'Signs out every existing session.',
    request: { body: ResetPasswordBody },
    response: MessageSchema,
    errors: [429],
    handler: async ({ body }) => {
        await auth.resetPassword(body);
        return { message: 'Password updated. Please sign in.' };
    },
});

r.post('/password/change', {
    middleware: [authLimiter],
    summary: 'Change the password of the signed-in user',
    description: 'Signs out every session, including this one.',
    auth: 'required',
    request: { body: ChangePasswordBody },
    response: MessageSchema,
    handler: async ({ user, body, res }) => {
        await auth.changePassword(user.id, body);
        res.clearCookie(REFRESH_COOKIE, cookieOptions());
        return { message: 'Password changed. Please sign in again.' };
    },
});

r.post('/email-change/confirm', {
    middleware: [authLimiter],
    summary: 'Confirm a new email address with the token from the email link',
    description:
        'Works without being signed in. The old address is notified; earlier verification and reset links stop working.',
    request: { body: ConfirmEmailChangeBody },
    response: z.object({ email: z.email() }),
    errors: [409, 429],
    handler: ({ body }) => account.confirmEmailChange(body.token),
});

export default r.router;
