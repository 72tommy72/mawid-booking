import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { AppError, BadRequestError, ConflictError, fromDatabaseError, UnprocessableError } from './errors';
import { clock } from './clock';
import { prisma } from './prisma';
import { Prisma } from '../generated/prisma/client';

/**
 * Idempotency-Key for unsafe requests (the Stripe convention): a client that retries a request
 * after a timeout or a dropped connection sends the same key and gets the first outcome back,
 * instead of creating a second booking. Keys are scoped to the user and kept for 24 hours.
 *
 * - first request with a key: runs, and its outcome (success or a 4xx business error) is stored;
 * - same key, same request: the stored outcome is returned (header `Idempotent-Replayed: true`);
 * - same key, different request: 422 IDEMPOTENCY_KEY_REUSED;
 * - same key while the first is still running: 409 IDEMPOTENCY_IN_PROGRESS (retry shortly);
 * - 5xx / unexpected failures are not stored, so the retry runs again.
 */

const KEY_FORMAT = /^[A-Za-z0-9_-]{8,100}$/;
/** A reservation older than this without a result belongs to a crashed request and is taken over. */
const ABANDONED_AFTER_MS = 60_000;

export interface StoredResponse {
    status: number;
    body: unknown;
    location?: string;
}

type StoredOutcome =
    | { kind: 'response'; response: StoredResponse }
    | { kind: 'error'; status: number; code: string; message: string; details?: unknown };

export function readIdempotencyKey(req: Request): string | undefined {
    const key = req.get('idempotency-key');
    if (key === undefined) return undefined;
    if (!KEY_FORMAT.test(key)) {
        throw new BadRequestError(
            'Idempotency-Key must be 8–100 characters of letters, digits, "-" or "_" (a UUID works)',
            'INVALID_IDEMPOTENCY_KEY',
        );
    }
    return key;
}

export function requestFingerprint(req: Request): string {
    return createHash('sha256')
        .update(`${req.method} ${req.baseUrl}${req.path}\n${JSON.stringify(req.body ?? null)}`)
        .digest('hex');
}

function isUniqueViolation(e: unknown) {
    return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}

async function reserve(userId: string, key: string, fingerprint: string): Promise<StoredOutcome | null> {
    try {
        // createdAt from the application clock: abandonment is judged against the same clock
        await prisma.idempotencyKey.create({ data: { userId, key, requestHash: fingerprint, createdAt: clock.now() } });
        return null;
    } catch (e) {
        if (!isUniqueViolation(e)) throw e;
    }
    const existing = await prisma.idempotencyKey.findUniqueOrThrow({ where: { userId_key: { userId, key } } });
    if (existing.requestHash !== fingerprint) {
        throw new UnprocessableError('This Idempotency-Key was used for a different request', 'IDEMPOTENCY_KEY_REUSED');
    }
    if (existing.completedAt) return existing.responseBody as StoredOutcome;
    const abandoned = existing.createdAt.getTime() < clock.now().getTime() - ABANDONED_AFTER_MS;
    if (abandoned) {
        const { count } = await prisma.idempotencyKey.updateMany({
            where: { id: existing.id, completedAt: null, createdAt: existing.createdAt },
            data: { createdAt: clock.now() },
        });
        if (count === 1) return null; // taken over: run it
    }
    throw new ConflictError('A request with this Idempotency-Key is still being processed', 'IDEMPOTENCY_IN_PROGRESS');
}

async function store(userId: string, key: string, status: number, outcome: StoredOutcome) {
    await prisma.idempotencyKey.update({
        where: { userId_key: { userId, key } },
        data: { responseStatus: status, responseBody: outcome as Prisma.InputJsonValue, completedAt: clock.now() },
    });
}

/**
 * Runs `execute` at most once per (user, key) and request. Returns the response to send and
 * whether it is a replay; a stored business error is thrown again as the same AppError.
 */
export async function withIdempotency(
    userId: string,
    key: string,
    fingerprint: string,
    execute: () => Promise<StoredResponse>,
): Promise<{ response: StoredResponse; replayed: boolean }> {
    const previous = await reserve(userId, key, fingerprint);
    if (previous?.kind === 'response') return { response: previous.response, replayed: true };
    if (previous?.kind === 'error') {
        throw new AppError(previous.status, previous.code, previous.message, previous.details);
    }
    try {
        const response = await execute();
        await store(userId, key, response.status, { kind: 'response', response });
        return { response, replayed: false };
    } catch (e) {
        // database errors (e.g. the exclusion constraint's SLOT_TAKEN) are decided outcomes too
        const decided = e instanceof AppError ? e : fromDatabaseError(e);
        if (decided && decided.status < 500) {
            await store(userId, key, decided.status, {
                kind: 'error',
                status: decided.status,
                code: decided.code,
                message: decided.message,
                ...(decided.details !== undefined ? { details: decided.details } : {}),
            });
        } else {
            // not a decided outcome: forget the key so a retry runs again
            await prisma.idempotencyKey.deleteMany({ where: { userId, key, completedAt: null } });
        }
        throw e;
    }
}
