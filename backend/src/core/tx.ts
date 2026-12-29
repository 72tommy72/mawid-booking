import { setTimeout as sleep } from 'node:timers/promises';
import { Prisma } from '../generated/prisma/client';
import { logger } from './logger';
import { prisma } from './prisma';
import type { Tx } from './types';

const MAX_ATTEMPTS = 4;

/**
 * Transient transaction failures that are safe to retry from the start:
 * - deadlocks (40P01) — concurrent inserts checked by the same exclusion constraint can wait on each
 *   other's uncommitted rows; PostgreSQL aborts one of them
 * - serialization failures (40001)
 * Prisma reports both as P2034.
 */
export function isRetryableTransactionError(e: unknown): boolean {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError)) return false;
    if (e.code === 'P2034') return true;
    const cause = (e.meta as { driverAdapterError?: { cause?: { originalCode?: string } } } | undefined)
        ?.driverAdapterError?.cause;
    return cause?.originalCode === '40P01' || cause?.originalCode === '40001';
}

/**
 * Runs `fn` in one interactive transaction with bounded waiting/runtime, so a stuck
 * transaction cannot hold row locks indefinitely, and retries it (with jittered backoff)
 * when PostgreSQL aborts it for a deadlock or serialization failure. `fn` must therefore be
 * safe to re-run: never await network calls (email, payment APIs) inside it — do side
 * effects after commit (outbox/jobs).
 */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await prisma.$transaction(fn, { maxWait: 5_000, timeout: 10_000 });
        } catch (e) {
            if (!isRetryableTransactionError(e) || attempt >= MAX_ATTEMPTS) throw e;
            logger.warn({ attempt }, 'transaction aborted by the database (deadlock/serialization); retrying');
            await sleep(5 + Math.random() * 20 * attempt);
        }
    }
}
