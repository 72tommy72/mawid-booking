import { clock } from '../core/clock';
import { reportError } from '../core/error-reporting';
import { logger } from '../core/logger';
import { prisma } from '../core/prisma';
import type { JobName, JobPayloads } from './queue';

export type Handlers = { [N in JobName]: (payload: JobPayloads[N]) => Promise<void> };

interface ClaimedJob {
    id: string;
    name: string;
    payload: unknown;
    attempts: number;
    maxAttempts: number;
}

const LEASE_MS = 5 * 60_000;

/** Exponential backoff: 15 s, 30 s, 1 min, 2 min … capped at 1 hour. */
export function backoffMs(attempts: number): number {
    return Math.min(15_000 * 2 ** Math.max(attempts - 1, 0), 3_600_000);
}

/**
 * Claims up to `limit` due jobs. FOR UPDATE SKIP LOCKED lets any number of workers poll the same
 * table without taking the same job; a RUNNING job whose lease expired (its worker died) is due again.
 */
async function claim(limit: number): Promise<ClaimedJob[]> {
    const now = clock.now();
    const leaseUntil = new Date(now.getTime() + LEASE_MS);
    return prisma.$queryRaw<ClaimedJob[]>`
        UPDATE "Job" SET status = 'RUNNING', attempts = attempts + 1, "lockedUntil" = ${leaseUntil}
        WHERE id IN (
            SELECT id FROM "Job"
            WHERE (status = 'PENDING' AND "runAt" <= ${now})
               OR (status = 'RUNNING' AND "lockedUntil" < ${now})
            ORDER BY "runAt"
            LIMIT ${limit}
            FOR UPDATE SKIP LOCKED
        )
        RETURNING id, name, payload, attempts, "maxAttempts"`;
}

async function settle(job: ClaimedJob, error?: unknown) {
    const now = clock.now();
    if (!error) {
        await prisma.job.update({
            where: { id: job.id },
            data: { status: 'DONE', completedAt: now, lockedUntil: null },
        });
        return;
    }
    const message = error instanceof Error ? error.message : JSON.stringify(error);
    const dead = job.attempts >= job.maxAttempts;
    await prisma.job.update({
        where: { id: job.id },
        data: dead
            ? { status: 'FAILED', lastError: message.slice(0, 2000), lockedUntil: null }
            : {
                  status: 'PENDING',
                  lastError: message.slice(0, 2000),
                  lockedUntil: null,
                  runAt: new Date(now.getTime() + backoffMs(job.attempts)),
              },
    });
    if (dead) {
        // dead-lettered: nobody will retry it, so a human has to see it
        reportError(error, { jobId: job.id, jobName: job.name, attempts: job.attempts }, 'job failed permanently');
    } else {
        logger.warn(
            { jobId: job.id, name: job.name, attempts: job.attempts, error: message },
            'job failed, will retry',
        );
    }
}

/** Claims and runs one batch; returns how many jobs were processed. */
export async function processAvailableJobs(handlers: Handlers, limit = 10): Promise<number> {
    const jobs = await claim(limit);
    await Promise.all(
        jobs.map(async (job) => {
            const handler = handlers[job.name as JobName] as ((p: unknown) => Promise<void>) | undefined;
            try {
                if (!handler) throw new Error(`No handler for job "${job.name}"`);
                await handler(job.payload);
                await settle(job);
            } catch (e) {
                await settle(job, e);
            }
        }),
    );
    return jobs.length;
}
