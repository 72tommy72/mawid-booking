import bcrypt from 'bcryptjs';
import { config } from '../../config/env';
import { signAccessToken } from '../../core/auth';
import { clock } from '../../core/clock';
import { BadRequestError, ConflictError, ForbiddenError, UnauthorizedError } from '../../core/errors';
import { prisma } from '../../core/prisma';
import { withTransaction } from '../../core/tx';
import type { Tx } from '../../core/types';
import { deliver } from '../../email/mailer';
import {
    googleLinkedEmail,
    passwordChangedEmail,
    passwordResetEmail,
    twoFactorEmail,
    verificationEmail,
} from '../../email/templates';
import { Prisma, TokenPurpose, type User } from '../../generated/prisma/client';
import { withAvatar } from '../../media/dto';
import type { LocaleCode } from '../../i18n/locale';
import { toPublicUser } from '../users/users.dto';
import { hashToken, issueRefreshToken, newOpaqueToken } from './auth.tokens';
import { verifySecondFactor } from './two-factor.service';
import { googleVerifier } from './google';
import { randomBytes } from 'node:crypto';

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 30 * 60 * 1000;
/** Time to enter the second factor after the password. */
const TWO_FACTOR_CHALLENGE_TTL_MS = 5 * 60 * 1000;
/** Wrong codes allowed against one challenge before the password must be entered again. */
const TWO_FACTOR_MAX_ATTEMPTS = 5;
/**
 * Compared against when the email is unknown, so response time doesn't reveal whether an account
 * exists. It must use the same cost factor as real hashes, and is computed once, asynchronously.
 */
let dummyHash: Promise<string> | undefined;
const timingEqualizerHash = () => (dummyHash ??= bcrypt.hash('timing-equalizer', config.auth.bcryptRounds));

export interface Session {
    accessToken: string;
    tokenType: 'Bearer';
    expiresIn: number;
    user: ReturnType<typeof toPublicUser>;
    refreshToken: string;
    refreshExpiresAt: Date;
}

/** The password was right and the account uses two-factor: the code completes the sign-in. */
export interface TwoFactorChallenge {
    twoFactorRequired: true;
    challengeToken: string;
    expiresIn: number;
    methods: ('totp' | 'recovery_code')[];
}

export async function createOneTimeToken(
    user: Pick<User, 'id'>,
    purpose: TokenPurpose,
    ttlMs: number,
    newEmail?: string,
): Promise<string> {
    const token = newOpaqueToken();
    const now = clock.now();
    await prisma.$transaction([
        // a new link invalidates the previous ones
        prisma.oneTimeToken.updateMany({ where: { userId: user.id, purpose, usedAt: null }, data: { usedAt: now } }),
        prisma.oneTimeToken.create({
            data: {
                userId: user.id,
                purpose,
                tokenHash: hashToken(token),
                expiresAt: new Date(now.getTime() + ttlMs),
                newEmail,
            },
        }),
    ]);
    return token;
}

/** Marks a one-time token used exactly once (safe under concurrent requests) and returns its row. */
export async function consumeOneTimeToken(tx: Tx, token: string, purpose: TokenPurpose) {
    const now = clock.now();
    const row = await tx.oneTimeToken.findUnique({ where: { tokenHash: hashToken(token) } });
    const invalid = new BadRequestError('This link is invalid or has expired', 'INVALID_TOKEN');
    if (!row || row.purpose !== purpose || row.usedAt || row.expiresAt <= now) throw invalid;
    const { count } = await tx.oneTimeToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
    if (count !== 1) throw invalid;
    return { userId: row.userId, newEmail: row.newEmail };
}

async function sendVerification(user: Pick<User, 'id' | 'email' | 'name' | 'locale'>): Promise<void> {
    const token = await createOneTimeToken(user, TokenPurpose.EMAIL_VERIFICATION, VERIFICATION_TTL_MS);
    await deliver(verificationEmail(user, token));
}

/** `locale`: chosen in the form, else from the browser's Accept-Language (emails and notifications). */
export async function register(input: {
    name: string;
    email: string;
    password: string;
    locale: LocaleCode;
}): Promise<void> {
    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    if (existing?.emailVerifiedAt) {
        throw new ConflictError('An account with this email already exists', 'EMAIL_TAKEN');
    }
    if (existing) {
        // F-26: never overwrite the password of an unverified account; just re-send the link to its owner.
        await sendVerification(existing);
        return;
    }
    const user = await prisma.user.create({
        data: {
            name: input.name,
            email: input.email,
            locale: input.locale,
            passwordHash: await bcrypt.hash(input.password, config.auth.bcryptRounds),
        },
    });
    await sendVerification(user);
}

export async function resendVerification(email: string): Promise<void> {
    const user = await prisma.user.findUnique({ where: { email } });
    if (user && !user.emailVerifiedAt && user.isActive) await sendVerification(user);
}

export async function verifyEmail(token: string): Promise<void> {
    await withTransaction(async (tx) => {
        const { userId } = await consumeOneTimeToken(tx, token, TokenPurpose.EMAIL_VERIFICATION);
        await tx.user.update({ where: { id: userId }, data: { emailVerifiedAt: clock.now() } });
    });
}

async function openSession(
    user: Prisma.UserGetPayload<{ include: typeof withAvatar }>,
    userAgent?: string,
    familyId?: string,
): Promise<Session> {
    const refresh = await issueRefreshToken(prisma, user.id, { familyId, userAgent });
    return {
        accessToken: signAccessToken(user, refresh.familyId),
        tokenType: 'Bearer',
        expiresIn: config.auth.accessTtlSeconds,
        user: toPublicUser(user),
        refreshToken: refresh.token,
        refreshExpiresAt: refresh.expiresAt,
    };
}

export async function login(
    input: { email: string; password: string },
    userAgent?: string,
): Promise<Session | TwoFactorChallenge> {
    const user = await prisma.user.findUnique({ where: { email: input.email }, include: withAvatar });
    const ok = await bcrypt.compare(input.password, user?.passwordHash ?? (await timingEqualizerHash()));
    if (!user || !ok) throw new UnauthorizedError('Email or password is incorrect', 'INVALID_CREDENTIALS');
    if (!user.isActive) throw new ForbiddenError('This account has been disabled', 'ACCOUNT_DISABLED');
    if (!user.emailVerifiedAt)
        throw new ForbiddenError('Verify your email address before signing in', 'EMAIL_NOT_VERIFIED');
    return sessionOrChallenge(user, userAgent);
}

/** The second factor, when the account has one, comes between the first factor and the session. */
async function sessionOrChallenge(
    user: Prisma.UserGetPayload<{ include: typeof withAvatar }>,
    userAgent?: string,
): Promise<Session | TwoFactorChallenge> {
    if (user.twoFactorEnabledAt) {
        const challengeToken = await createOneTimeToken(
            user,
            TokenPurpose.TWO_FACTOR_LOGIN,
            TWO_FACTOR_CHALLENGE_TTL_MS,
        );
        return {
            twoFactorRequired: true,
            challengeToken,
            expiresIn: TWO_FACTOR_CHALLENGE_TTL_MS / 1000,
            methods: ['totp', 'recovery_code'],
        };
    }
    return openSession(user, userAgent);
}

/**
 * Second step of a sign-in with two-factor: the challenge from /login plus a code from the
 * authenticator app or a recovery code. A challenge allows a few wrong codes, then the password
 * must be entered again; it works once and for a few minutes.
 */
export async function completeTwoFactorLogin(
    input: { challengeToken: string; code: string },
    userAgent?: string,
): Promise<Session> {
    const now = clock.now();
    const invalidChallenge = new UnauthorizedError(
        'This sign-in expired; enter your email and password again',
        'INVALID_CHALLENGE',
    );
    // every attempt is claimed atomically first, so parallel guesses can't exceed the limit
    const [challenge] = await prisma.$queryRaw<{ id: string; userId: string; attempts: number }[]>`
        UPDATE "OneTimeToken" SET attempts = attempts + 1
        WHERE "tokenHash" = ${hashToken(input.challengeToken)}
          AND purpose = 'TWO_FACTOR_LOGIN'
          AND "usedAt" IS NULL
          AND "expiresAt" > ${now}
          AND attempts < ${TWO_FACTOR_MAX_ATTEMPTS}
        RETURNING id, "userId", attempts`;
    if (!challenge) throw invalidChallenge;
    let verified: Awaited<ReturnType<typeof verifySecondFactor>>;
    try {
        verified = await withTransaction(async (tx) => {
            const result = await verifySecondFactor(tx, challenge.userId, input.code);
            // spend the challenge in the same transaction as the code
            const { count } = await tx.oneTimeToken.updateMany({
                where: { id: challenge.id, usedAt: null },
                data: { usedAt: now },
            });
            if (count !== 1) throw invalidChallenge;
            return result;
        });
    } catch (e) {
        if (
            e instanceof UnauthorizedError &&
            e.code === 'INVALID_TWO_FACTOR_CODE' &&
            challenge.attempts >= TWO_FACTOR_MAX_ATTEMPTS
        ) {
            await prisma.oneTimeToken.updateMany({ where: { id: challenge.id, usedAt: null }, data: { usedAt: now } });
        }
        throw e;
    }
    const user = await prisma.user.findUniqueOrThrow({ where: { id: challenge.userId }, include: withAvatar });
    if (!user.isActive) throw new ForbiddenError('This account has been disabled', 'ACCOUNT_DISABLED');
    if (verified.method === 'recovery_code') {
        await deliver(twoFactorEmail(user, 'recovery-code-used', verified.remaining));
    }
    return openSession(user, userAgent);
}

/**
 * Rotates a refresh token. Presenting a token that was already rotated means it was copied:
 * the whole token family is revoked and the caller must sign in again.
 */
export async function refresh(token: string | undefined, userAgent?: string): Promise<Session> {
    if (!token) throw new UnauthorizedError('Refresh token missing', 'INVALID_REFRESH_TOKEN');
    const now = clock.now();
    const row = await prisma.refreshToken.findUnique({
        where: { tokenHash: hashToken(token) },
        include: { user: { include: withAvatar } },
    });
    if (!row) throw new UnauthorizedError('Invalid refresh token', 'INVALID_REFRESH_TOKEN');

    if (row.revokedAt) {
        if (row.replacedById) {
            await prisma.refreshToken.updateMany({
                where: { familyId: row.familyId, revokedAt: null },
                data: { revokedAt: now },
            });
            throw new UnauthorizedError('Refresh token reuse detected; please sign in again', 'REFRESH_TOKEN_REUSED');
        }
        throw new UnauthorizedError('Refresh token revoked', 'INVALID_REFRESH_TOKEN');
    }
    if (row.expiresAt <= now) throw new UnauthorizedError('Refresh token expired', 'INVALID_REFRESH_TOKEN');
    if (!row.user.isActive) throw new UnauthorizedError('Account disabled', 'ACCOUNT_DISABLED');

    return withTransaction(async (tx) => {
        const next = await issueRefreshToken(tx, row.userId, { familyId: row.familyId, userAgent });
        const { count } = await tx.refreshToken.updateMany({
            where: { id: row.id, revokedAt: null },
            data: { revokedAt: now, replacedById: next.id },
        });
        if (count !== 1) throw new UnauthorizedError('Refresh token already used', 'REFRESH_TOKEN_REUSED');
        return {
            accessToken: signAccessToken(row.user, row.familyId),
            tokenType: 'Bearer' as const,
            expiresIn: config.auth.accessTtlSeconds,
            user: toPublicUser(row.user),
            refreshToken: next.token,
            refreshExpiresAt: next.expiresAt,
        };
    });
}

export async function logout(token: string | undefined): Promise<void> {
    if (!token) return;
    await prisma.refreshToken.updateMany({
        where: { tokenHash: hashToken(token), revokedAt: null },
        data: { revokedAt: clock.now() },
    });
}

export async function logoutAll(userId: string): Promise<void> {
    await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: clock.now() } });
}

export async function forgotPassword(email: string): Promise<void> {
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) return; // same response either way (no account enumeration)
    const token = await createOneTimeToken(user, TokenPurpose.PASSWORD_RESET, RESET_TTL_MS);
    await deliver(passwordResetEmail(user, token));
}

export async function resetPassword(input: { token: string; password: string }): Promise<void> {
    const passwordHash = await bcrypt.hash(input.password, config.auth.bcryptRounds);
    const user = await withTransaction(async (tx) => {
        const { userId } = await consumeOneTimeToken(tx, input.token, TokenPurpose.PASSWORD_RESET);
        const now = clock.now();
        const current = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        const updated = await tx.user.update({
            where: { id: userId },
            // receiving the reset email proves ownership of the address. A reset is how people
            // recover a taken-over account: a Google link someone else added goes too (the owner's
            // own Google account, same email, links again on its next sign-in)
            data: { passwordHash, emailVerifiedAt: current.emailVerifiedAt ?? now, googleSubject: null },
        });
        await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
        await cancelPendingEmailChange(tx, userId, now);
        return updated;
    });
    await deliver(passwordChangedEmail(user));
}

/**
 * A new password also voids a pending email change: whoever requested it with the old password
 * (possibly someone who had stolen it) cannot finish moving the account to their address.
 */
async function cancelPendingEmailChange(db: Tx | typeof prisma, userId: string, now: Date) {
    await db.oneTimeToken.updateMany({
        where: { userId, purpose: TokenPurpose.EMAIL_CHANGE, usedAt: null },
        data: { usedAt: now },
    });
}

export async function changePassword(
    userId: string,
    input: { currentPassword: string; newPassword: string },
): Promise<void> {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
        throw new BadRequestError('Current password is incorrect', 'INVALID_CURRENT_PASSWORD');
    }
    const passwordHash = await bcrypt.hash(input.newPassword, config.auth.bcryptRounds);
    await withTransaction(async (tx) => {
        const now = clock.now();
        await tx.user.update({ where: { id: userId }, data: { passwordHash } });
        await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
        await cancelPendingEmailChange(tx, userId, now);
    });
    await deliver(passwordChangedEmail(user));
}

// ---- Sign in with Google ----------------------------------------------------------------------------

/** A password nobody knows (Google-only accounts set one through "forgot password" if they want). */
const unusablePassword = () => bcrypt.hash(randomBytes(32).toString('hex'), config.auth.bcryptRounds);

/**
 * Signs in with a Google ID token. The Google account is matched by its id, else by its verified
 * email: an existing account is linked (and an unverified one is taken over by the verified owner:
 * its password, possibly set by someone who registered the address first, stops working), else a
 * new account is created. Two-factor still applies.
 */
export async function googleSignIn(
    input: { idToken: string; locale: LocaleCode },
    userAgent?: string,
): Promise<(Session & { isNewUser: boolean }) | TwoFactorChallenge> {
    const google = await googleVerifier().verify(input.idToken);
    if (!google.emailVerified) {
        throw new UnauthorizedError('Your Google account email is not verified', 'GOOGLE_EMAIL_NOT_VERIFIED');
    }
    let isNewUser = false;
    let user = await prisma.user.findUnique({ where: { googleSubject: google.sub }, include: withAvatar });
    if (!user) {
        const existing = await prisma.user.findUnique({ where: { email: google.email } });
        if (existing?.googleSubject) {
            throw new ConflictError(
                'This email belongs to an account linked to another Google account',
                'GOOGLE_ACCOUNT_MISMATCH',
            );
        }
        if (existing) {
            const now = clock.now();
            const takeover = !existing.emailVerifiedAt;
            user = await withTransaction(async (tx) => {
                if (takeover) {
                    await tx.refreshToken.updateMany({
                        where: { userId: existing.id, revokedAt: null },
                        data: { revokedAt: now },
                    });
                    await tx.oneTimeToken.updateMany({
                        where: { userId: existing.id, usedAt: null },
                        data: { usedAt: now },
                    });
                }
                return tx.user.update({
                    where: { id: existing.id },
                    data: {
                        googleSubject: google.sub,
                        ...(takeover ? { emailVerifiedAt: now, passwordHash: await unusablePassword() } : {}),
                    },
                    include: withAvatar,
                });
            });
        } else {
            try {
                user = await prisma.user.create({
                    data: {
                        name: google.name.length >= 2 ? google.name : google.email,
                        email: google.email,
                        locale: input.locale,
                        googleSubject: google.sub,
                        emailVerifiedAt: clock.now(),
                        passwordHash: await unusablePassword(),
                    },
                    include: withAvatar,
                });
                isNewUser = true;
            } catch (e) {
                // a concurrent first sign-in created it: sign in to that one
                if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
                    user = await prisma.user.findUniqueOrThrow({
                        where: { googleSubject: google.sub },
                        include: withAvatar,
                    });
                } else throw e;
            }
        }
    }
    if (!user.isActive) throw new ForbiddenError('This account has been disabled', 'ACCOUNT_DISABLED');
    const result = await sessionOrChallenge(user, userAgent);
    return 'twoFactorRequired' in result ? result : { ...result, isNewUser };
}

/**
 * Links Google to the signed-in account (any email), so either way of signing in works. Needs the
 * password, like every other lasting change of how one signs in; the owner is emailed.
 */
export async function linkGoogle(userId: string, input: { idToken: string; password: string }) {
    const current = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await bcrypt.compare(input.password, current.passwordHash))) {
        throw new BadRequestError('Password is incorrect', 'INVALID_CURRENT_PASSWORD');
    }
    const google = await googleVerifier().verify(input.idToken);
    const owner = await prisma.user.findUnique({ where: { googleSubject: google.sub }, select: { id: true } });
    if (owner && owner.id !== userId) {
        throw new ConflictError('This Google account is linked to another account', 'GOOGLE_ACCOUNT_IN_USE');
    }
    const user = await prisma.user.update({
        where: { id: userId },
        data: { googleSubject: google.sub },
        include: withAvatar,
    });
    if (current.googleSubject !== google.sub) await deliver(googleLinkedEmail(user));
    return toPublicUser(user);
}

/** Unlinking needs the password, which proves the account can still be signed in to without Google. */
export async function unlinkGoogle(userId: string, password: string) {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await bcrypt.compare(password, user.passwordHash))) {
        throw new BadRequestError(
            'Password is incorrect. Without a password, set one with "forgot password" first.',
            'INVALID_CURRENT_PASSWORD',
        );
    }
    if (!user.googleSubject) throw new ConflictError('Google is not linked', 'GOOGLE_NOT_LINKED');
    await prisma.user.update({ where: { id: userId }, data: { googleSubject: null } });
}
