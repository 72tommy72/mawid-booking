import { createHash, randomInt } from 'node:crypto';
import { z } from 'zod';
import { clock } from '../../core/clock';
import { encryptSecret } from '../../core/crypto';
import { AppError, BadRequestError, ConflictError, UnprocessableError } from '../../core/errors';
import { prisma } from '../../core/prisma';
import { zPhone } from '../../core/schemas';
import { withTransaction } from '../../core/tx';
import type { Actor } from '../../core/types';
import { phoneCodeText } from '../../email/templates';
import { enqueue } from '../../jobs/queue';
import { textSender, toE164 } from '../../messaging/sms';
import { withAvatar } from '../../media/dto';
import { toPublicUser } from './users.dto';

/**
 * Confirming a phone number with a 6-digit code sent by SMS. A confirmed number receives SMS and
 * WhatsApp notifications (when the user turns them on). Codes are stored hashed, expire after
 * 10 minutes and allow 5 attempts. Sending is limited to one code a minute and 5 an hour, both per
 * account and per number (whatever the account: many accounts cannot flood one number). The code
 * travels to the worker encrypted, so the outbox table never holds it in clear text.
 */

const CODE_TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const RESEND_AFTER_SECONDS = 60;
const MAX_CODES_PER_HOUR = 5;

class TooManyRequestsError extends AppError {
    constructor(message: string, code: string, details?: unknown) {
        super(429, code, message, details);
    }
}

export const StartPhoneVerificationBody = z.object({
    phone: zPhone.optional().meta({ description: 'The number to confirm; default: the phone on your profile' }),
});
export const ConfirmPhoneBody = z.object({
    code: z
        .string()
        .trim()
        .regex(/^\d{6}$/, 'Enter the 6-digit code from the SMS'),
});
export const PhoneVerificationStartedSchema = z
    .object({
        phone: z.string().meta({ example: '+201001234567', description: 'The number the code went to (E.164)' }),
        expiresIn: z.number().meta({ description: 'Seconds the code stays valid' }),
        resendAfter: z.number().meta({ description: 'Seconds before another code can be sent' }),
    })
    .meta({ id: 'PhoneVerificationStarted' });

const hashCode = (userId: string, code: string) => createHash('sha256').update(`${userId}:${code}`).digest('hex');

/** Advisory-lock namespace of code requests (two-key form: never clashes with single-key locks). */
const LOCK_SPACE = 7101;

/** The resend wait and the hourly cap, over the codes sent in the last hour (newest first). */
function assertCanSend(recent: { createdAt: Date }[], now: Date) {
    const last = recent[0];
    if (last && now.getTime() - last.createdAt.getTime() < RESEND_AFTER_SECONDS * 1000) {
        const wait = Math.ceil((last.createdAt.getTime() + RESEND_AFTER_SECONDS * 1000 - now.getTime()) / 1000);
        throw new TooManyRequestsError(`Wait ${wait} seconds before asking for another code`, 'RESEND_TOO_SOON', {
            retryAfter: wait,
        });
    }
    if (recent.length >= MAX_CODES_PER_HOUR) {
        throw new TooManyRequestsError('Too many codes in the last hour; try again later', 'TOO_MANY_CODES');
    }
}

export async function startVerification(actor: Actor, input: { phone?: string }) {
    if (!textSender().channels.has('sms')) {
        throw new UnprocessableError('Text messages are not enabled on this server', 'SMS_UNAVAILABLE');
    }
    const user = await prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
    const raw = input.phone ?? user.phone;
    if (!raw) throw new UnprocessableError('Add a phone number first', 'PHONE_MISSING');
    const phone = toE164(raw);
    if (!phone) throw new UnprocessableError('This is not a valid phone number', 'INVALID_PHONE');
    if (user.phoneVerifiedAt && user.phone === phone) {
        throw new ConflictError('This number is already confirmed', 'PHONE_ALREADY_VERIFIED');
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await withTransaction(async (tx) => {
        // one request at a time per account and per number, so parallel requests can't pass the limits
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${LOCK_SPACE}::int, hashtext(${actor.id}))`;
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${LOCK_SPACE}::int, hashtext(${phone}))`;
        const now = clock.now();
        const hourAgo = new Date(now.getTime() - 3_600_000);
        const [byUser, byNumber] = await Promise.all([
            tx.phoneVerification.findMany({
                where: { userId: actor.id, createdAt: { gt: hourAgo } },
                orderBy: { createdAt: 'desc' },
                select: { createdAt: true },
            }),
            tx.phoneVerification.findMany({
                where: { phone, createdAt: { gt: hourAgo } },
                orderBy: { createdAt: 'desc' },
                select: { createdAt: true },
            }),
        ]);
        assertCanSend(byUser, now);
        assertCanSend(byNumber, now);

        // a new code replaces the previous ones
        await tx.phoneVerification.updateMany({ where: { userId: actor.id, usedAt: null }, data: { usedAt: now } });
        await tx.phoneVerification.create({
            data: {
                userId: actor.id,
                phone,
                codeHash: hashCode(actor.id, code),
                expiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60_000),
                createdAt: now,
            },
        });
        await enqueue(
            tx,
            'text.send',
            {
                channel: 'sms',
                to: phone,
                sealedBody: encryptSecret(phoneCodeText(code, CODE_TTL_MINUTES, user.locale)),
            },
            { maxAttempts: 3 },
        );
    });
    return { phone, expiresIn: CODE_TTL_MINUTES * 60, resendAfter: RESEND_AFTER_SECONDS };
}

/** The right code confirms the number and makes it the account phone. */
export async function confirmVerification(actor: Actor, input: { code: string }) {
    const now = clock.now();
    const expired = new UnprocessableError('The code expired; ask for a new one', 'CODE_EXPIRED');
    const latest = await prisma.phoneVerification.findFirst({
        where: { userId: actor.id, usedAt: null },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
    });
    if (!latest) throw expired;
    // every attempt is claimed atomically first, so parallel guesses can't exceed the limit
    const [pending] = await prisma.$queryRaw<{ id: string; phone: string; codeHash: string; attempts: number }[]>`
        UPDATE "PhoneVerification" SET attempts = attempts + 1
        WHERE id = ${latest.id} AND "usedAt" IS NULL AND "expiresAt" > ${now} AND attempts < ${MAX_ATTEMPTS}
        RETURNING id, phone, "codeHash", attempts`;
    if (!pending) throw expired;
    if (pending.codeHash !== hashCode(actor.id, input.code)) {
        throw new BadRequestError('The code is not correct', 'INVALID_CODE', {
            attemptsLeft: Math.max(0, MAX_ATTEMPTS - pending.attempts),
        });
    }
    const user = await withTransaction(async (tx) => {
        const { count } = await tx.phoneVerification.updateMany({
            where: { id: pending.id, usedAt: null },
            data: { usedAt: now },
        });
        if (count !== 1) throw new UnprocessableError('The code expired; ask for a new one', 'CODE_EXPIRED');
        return tx.user.update({
            where: { id: actor.id },
            data: { phone: pending.phone, phoneVerifiedAt: now },
            include: withAvatar,
        });
    });
    return toPublicUser(user);
}
