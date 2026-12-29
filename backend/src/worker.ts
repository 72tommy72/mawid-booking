import { config } from './config/env'; // first: loads .env and validates it
import { setTimeout as sleep } from 'node:timers/promises';
import { flushErrorReports, initErrorReporting, installCrashHandlers, reportError } from './core/error-reporting';
import { logger } from './core/logger';
import { prisma } from './core/prisma';
import { handlers } from './jobs/handlers';
import { processAvailableJobs } from './jobs/runner';
import { startSchedules } from './jobs/scheduled';

/**
 * Background worker: drains the job outbox and runs the scheduled tasks.
 * Any number of workers can run side by side (claims use FOR UPDATE SKIP LOCKED,
 * scheduled tasks are idempotent claims). SIGTERM stops polling and the schedules, lets the
 * current batch finish (up to SHUTDOWN_TIMEOUT_MS), then exits.
 */
let stopping = false;

async function drainLoop() {
    while (!stopping) {
        try {
            const processed = await processAvailableJobs(handlers, config.jobs.batchSize);
            if (processed === 0) await sleep(config.jobs.pollIntervalMs);
        } catch (err) {
            reportError(err, {}, 'job loop error');
            await sleep(config.jobs.pollIntervalMs);
        }
    }
}

async function main() {
    initErrorReporting('worker');
    installCrashHandlers();
    await prisma.$connect();
    const stopSchedules = startSchedules();
    const loop = drainLoop();
    logger.info({ pollIntervalMs: config.jobs.pollIntervalMs }, 'worker started');

    const shutdown = async (signal: string) => {
        if (stopping) return;
        stopping = true;
        logger.info({ signal }, 'worker stopping');
        stopSchedules();
        // let the current batch finish; a batch stuck past the timeout is abandoned and its
        // jobs are picked up again when their lease expires
        const finished = await Promise.race([
            loop.then(() => true),
            sleep(config.shutdown.timeoutMs).then(() => false),
        ]);
        if (!finished) logger.warn({ timeoutMs: config.shutdown.timeoutMs }, 'worker stopped with a batch in flight');
        await prisma.$disconnect();
        await flushErrorReports();
        process.exit(finished ? 0 : 1);
    };
    process.once('SIGTERM', () => void shutdown('SIGTERM'));
    process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
    reportError(err, {}, 'worker failed to start');
    void flushErrorReports().finally(() => process.exit(1));
});
