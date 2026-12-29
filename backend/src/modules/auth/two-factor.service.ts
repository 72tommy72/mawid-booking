import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { config } from '../../config/env';
import { audit } from '../../core/audit';
import { clock } from '../../core/clock';
import { decryptSecret, encryptSecret } from '../../core/crypto';
import {
    AppError,
    BadRequestError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    UnauthorizedError,
} from '../../core/errors';
import { logger } from '../../core/logger';
import { prisma } from '../../core/prisma';
import { generateTotpSecret, otpauthUrl, verifyTotp } from '../../core/totp';
import { withTransaction } from '../../core/tx';
import type { Actor, Tx } from '../../core/types';
import { deliver } from '../../email/mailer';
import { twoFactorEmail } from '../../email/templates';
import { Role } from '../../generated/prisma/enums';
import { enqueue } from '../../jobs/queue';
import { withAvatar } from '../../media/dto';

/**
 * Two-factor authentication with TOTP authenticator apps (RFC 6238) and single-use recovery codes.
 *
 * Setup is two steps so a mistyped secret never locks anyone out: /setup stores a pending secret
 * (password required) and returns it with its otpauth:// URI for the QR code; /enable confirms it
 * with a code from the app, turns 2FA on, signs out the other sessions and returns the recovery
 * codes (shown once). Secrets are encrypted at rest, recovery codes stored as hashes.
 */

export const RECOVERY_CODE_COUNT = 10;

// ---- schemas -------------------------------------------------------------------------------------

const zCode = z
    .string()
    .trim()
    .min(6)
    .max(20)
    .meta({ description: '6-digit code from the authenticator app, or a recovery code', example: '492039' });

export const PasswordBody = z.object({ password: z.string().min(1).max(200) });
export const EnableTwoFactorBody = z.object({
    code: z
        .string()
        .trim()
        .regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app')
        .meta({ example: '492039' }),
});
export const PasswordAndCodeBody = z.object({ password: z.string().min(1).max(200), code: zCode });
export const SecondFactorBody = z.object({
    challengeToken: z.string().min(20).max(200).meta({ description: 'From the sign-in answer' }),
    code: zCode,
});

export const TwoFactorStatusSchema = z
    .object({
        enabled: z.boolean(),
        enabledAt: z.iso.datetime().nullable(),
        recoveryCodesLeft: z.number().int(),
        required: z.boolean().meta({ description: 'Your role must use two-factor authentication' }),
        pendingSetup: z.boolean().meta({ description: 'A setup was started and waits for the confirming code' }),
    })
    .meta({ id: 'TwoFactorStatus' });

export const TwoFactorSetupSchema = z
    .object({
        secret: z.string().meta({ description: 'Base32 secret, for manual entry in the app' }),
        otpauthUrl: z.string().meta({ description: 'Show it as a QR code for the authenticator app' }),
        issuer: z.string(),
        account: z.string(),
        digits: z.literal(6),
        period: z.literal(30),
    })
    .meta({ id: 'TwoFactorSetup' });

export const RecoveryCodesSchema = z
    .object({
        recoveryCodes: z
            .array(z.string())
            .meta({ description: 'Shown once. Each works one time in place of an app code.' }),
    })
    .meta({ id: 'RecoveryCodes' });

// ---- helpers ----------------------------------------------------------------------------------------

const normalizeRecoveryCode = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, '');
const hashRecoveryCode = (code: string) => createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');

/** "k3p9-x7qa-2m": 50 bits from an unambiguous alphabet, easy to read out and type. */
function newRecoveryCode(): string {
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    const bytes = randomBytes(10);
    let raw = '';
    for (const byte of bytes) raw += alphabet[byte % alphabet.length];
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 10)}`;
}

async function replaceRecoveryCodes(tx: Tx, userId: string): Promise<string[]> {
    await tx.twoFactorRecoveryCode.deleteMany({ where: { userId } });
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
    await tx.twoFactorRecoveryCode.createMany({
        data: codes.map((c) => ({ userId, codeHash: hashRecoveryCode(c), createdAt: clock.now() })),
    });
    return codes;
}

async function checkPassword(passwordHash: string, password: string) {
    if (!(await bcrypt.compare(password, passwordHash))) {
        throw new BadRequestError('Password is incorrect', 'INVALID_CURRENT_PASSWORD');
    }
}

/**
 * A secret that no longer decrypts means DATA_ENCRYPTION_KEY changed: say so plainly (an
 * administrator can reset the user's two-factor) instead of failing with a bare 500.
 */
function readSecret(stored: string): string {
    try {
        return decryptSecret(stored);
    } catch (err) {
        logger.error(
            { error: (err as Error).message },
            'two-factor secret cannot be decrypted: was DATA_ENCRYPTION_KEY changed?',
        );
        throw new AppError(
            503,
            'TWO_FACTOR_UNAVAILABLE',
            'Two-factor authentication is unavailable for this account; contact support to reset it',
        );
    }
}

export const isTwoFactorRequired = (role: Role) => role === Role.ADMIN && config.security.twoFactorRequiredForAdmins;

/**
 * Checks a second factor for a user whose 2FA is on: a 6-digit code goes to the authenticator
 * secret (each step accepted once), anything else is tried as a recovery code (each used once).
 * The user row is locked, so two concurrent requests cannot both use the same code.
 */
export async function verifySecondFactor(
    tx: Tx,
    userId: string,
    code: string,
): Promise<{ method: 'totp' } | { method: 'recovery_code'; remaining: number }> {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { totpSecret: true, totpLastStep: true },
    });
    const invalid = new UnauthorizedError('The code is not valid', 'INVALID_TWO_FACTOR_CODE');
    if (!user.totpSecret) throw invalid;
    const now = clock.now();
    const trimmed = code.trim();
    if (/^\d{6}$/.test(trimmed)) {
        const step = verifyTotp(readSecret(user.totpSecret), trimmed, now, user.totpLastStep);
        if (step === null) throw invalid;
        await tx.user.update({ where: { id: userId }, data: { totpLastStep: step } });
        return { method: 'totp' };
    }
    const { count } = await tx.twoFactorRecoveryCode.updateMany({
        where: { userId, codeHash: hashRecoveryCode(trimmed), usedAt: null },
        data: { usedAt: now },
    });
    if (count !== 1) throw invalid;
    const remaining = await tx.twoFactorRecoveryCode.count({ where: { userId, usedAt: null } });
    return { method: 'recovery_code', remaining };
}

/** Turns 2FA off and forgets its secrets (account deletion, admin reset, disable). */
export async function clearTwoFactor(tx: Tx, userId: string): Promise<void> {
    await tx.user.update({
        where: { id: userId },
        data: { twoFactorEnabledAt: null, totpSecret: null, totpPendingSecret: null, totpLastStep: null },
    });
    await tx.twoFactorRecoveryCode.deleteMany({ where: { userId } });
}

// ---- self-service ---------------------------------------------------------------------------------

export async function status(actor: Actor) {
    const user = await prisma.user.findUniqueOrThrow({
        where: { id: actor.id },
        select: { role: true, twoFactorEnabledAt: true, totpPendingSecret: true },
    });
    const recoveryCodesLeft = user.twoFactorEnabledAt
        ? await prisma.twoFactorRecoveryCode.count({ where: { userId: actor.id, usedAt: null } })
        : 0;
    return {
        enabled: user.twoFactorEnabledAt !== null,
        enabledAt: user.twoFactorEnabledAt?.toISOString() ?? null,
        recoveryCodesLeft,
        required: isTwoFactorRequired(user.role),
        pendingSetup: user.totpPendingSecret !== null,
    };
}

/** Step 1: a new pending secret (replaces an unconfirmed one). Refused while 2FA is on. */
export async function startSetup(actor: Actor, input: { password: string }) {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
    await checkPassword(user.passwordHash, input.password);
    if (user.twoFactorEnabledAt) {
        throw new ConflictError('Two-factor authentication is already on', 'TWO_FACTOR_ALREADY_ENABLED');
    }
    const secret = generateTotpSecret();
    await prisma.user.update({ where: { id: actor.id }, data: { totpPendingSecret: encryptSecret(secret) } });
    const issuer = config.security.totpIssuer;
    return {
        secret,
        otpauthUrl: otpauthUrl(issuer, user.email, secret),
        issuer,
        account: user.email,
        digits: 6 as const,
        period: 30 as const,
    };
}

/** Step 2: the app's code proves the secret was saved; 2FA turns on and the recovery codes are issued. */
export async function enable(actor: Actor, input: { code: string }) {
    const result = await withTransaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${actor.id} FOR UPDATE`;
        const user = await tx.user.findUniqueOrThrow({ where: { id: actor.id } });
        if (user.twoFactorEnabledAt) {
            throw new ConflictError('Two-factor authentication is already on', 'TWO_FACTOR_ALREADY_ENABLED');
        }
        if (!user.totpPendingSecret) {
            throw new ConflictError('Start the setup first (POST /me/2fa/setup)', 'TWO_FACTOR_SETUP_NOT_STARTED');
        }
        const now = clock.now();
        const step = verifyTotp(readSecret(user.totpPendingSecret), input.code, now);
        if (step === null) throw new BadRequestError('The code is not valid', 'INVALID_TWO_FACTOR_CODE');
        await tx.user.update({
            where: { id: actor.id },
            data: {
                totpSecret: user.totpPendingSecret,
                totpPendingSecret: null,
                totpLastStep: step,
                twoFactorEnabledAt: now,
            },
        });
        // whoever may have had the password is out; this session stays signed in
        await tx.refreshToken.updateMany({
            where: {
                userId: actor.id,
                revokedAt: null,
                ...(actor.sessionId ? { familyId: { not: actor.sessionId } } : {}),
            },
            data: { revokedAt: now },
        });
        const recoveryCodes = await replaceRecoveryCodes(tx, actor.id);
        return { user, recoveryCodes };
    });
    await deliver(twoFactorEmail(result.user, 'enabled'));
    return { recoveryCodes: result.recoveryCodes };
}

/** Needs the password and a current code (or a recovery code). Refused when the role requires 2FA. */
export async function disable(actor: Actor, input: { password: string; code: string }) {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
    await checkPassword(user.passwordHash, input.password);
    if (!user.twoFactorEnabledAt) throw new ConflictError('Two-factor authentication is off', 'TWO_FACTOR_NOT_ENABLED');
    if (isTwoFactorRequired(user.role)) {
        throw new ForbiddenError('Administrators must keep two-factor authentication on', 'TWO_FACTOR_REQUIRED');
    }
    await withTransaction(async (tx) => {
        await verifySecondFactor(tx, actor.id, input.code);
        await clearTwoFactor(tx, actor.id);
    });
    await deliver(twoFactorEmail(user, 'disabled'));
}

/** New recovery codes replace every previous one (used or not). */
export async function regenerateRecoveryCodes(actor: Actor, input: { password: string; code: string }) {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
    await checkPassword(user.passwordHash, input.password);
    if (!user.twoFactorEnabledAt) throw new ConflictError('Two-factor authentication is off', 'TWO_FACTOR_NOT_ENABLED');
    const recoveryCodes = await withTransaction(async (tx) => {
        await verifySecondFactor(tx, actor.id, input.code);
        return replaceRecoveryCodes(tx, actor.id);
    });
    return { recoveryCodes };
}

// ---- administration -------------------------------------------------------------------------------

/**
 * For a user who lost both the phone and the recovery codes (after verifying their identity out
 * of band): 2FA is turned off, every session ends, the owner is told by email. Audited.
 */
export async function adminReset(admin: Actor, userId: string, reason: string) {
    if (userId === admin.id) {
        throw new ForbiddenError(
            'Ask another administrator to reset your two-factor authentication',
            'SELF_MODIFICATION',
        );
    }
    return withTransaction(async (tx) => {
        const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
        if (!locked) throw new NotFoundError('User');
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        if (!user.twoFactorEnabledAt) {
            throw new ConflictError('Two-factor authentication is off for this user', 'TWO_FACTOR_NOT_ENABLED');
        }
        await clearTwoFactor(tx, userId);
        const { count: revokedSessions } = await tx.refreshToken.updateMany({
            where: { userId, revokedAt: null },
            data: { revokedAt: clock.now() },
        });
        await audit(tx, {
            actorId: admin.id,
            action: 'user.two_factor_reset',
            targetType: 'User',
            targetId: userId,
            details: { reason, revokedSessions },
        });
        await enqueue(tx, 'email.send', twoFactorEmail(user, 'reset-by-admin'));
        return tx.user.findUniqueOrThrow({ where: { id: userId }, include: withAvatar });
    });
}
