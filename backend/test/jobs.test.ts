/** P7-1 — the transactional outbox and its runner. */
import { prisma } from '../src/core/prisma';
import { withTransaction } from '../src/core/tx';
import { sentEmails } from '../src/email/mailer';
import { handlers } from '../src/jobs/handlers';
import { enqueue } from '../src/jobs/queue';
import { backoffMs, processAvailableJobs, type Handlers } from '../src/jobs/runner';
import { truncateAll } from './helpers/db';
import { clearEmails } from './helpers/email';
import { drainJobs } from './helpers/jobs';
import { freezeClock, restoreClock } from './helpers/scenario';

const email = { to: 'a@example.com', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' };

beforeEach(async () => {
    await truncateAll();
    clearEmails();
    restoreClock();
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

describe('transactional outbox (P7-1)', () => {
    it('a job exists only if the transaction that enqueued it commits', async () => {
        await expect(
            withTransaction(async (tx) => {
                await enqueue(tx, 'email.send', email);
                throw new Error('rolled back');
            }),
        ).rejects.toThrow('rolled back');
        expect(await prisma.job.count()).toBe(0);

        await withTransaction((tx) => enqueue(tx, 'email.send', email));
        expect(await prisma.job.count()).toBe(1);
    });

    it('runs due jobs and marks them DONE', async () => {
        await enqueue(prisma, 'email.send', email);
        expect(await drainJobs()).toBe(1);
        expect(sentEmails).toHaveLength(1);
        expect((await prisma.job.findFirstOrThrow()).status).toBe('DONE');
    });

    it('does not run jobs scheduled for later', async () => {
        await enqueue(prisma, 'email.send', email, { runAt: new Date(Date.now() + 60_000) });
        expect(await drainJobs()).toBe(0);
    });

    it('retries failures with exponential backoff, then dead-letters after maxAttempts', async () => {
        const failing: Handlers = { ...handlers, 'email.send': () => Promise.reject(new Error('SMTP down')) };
        await enqueue(prisma, 'email.send', email, { maxAttempts: 3 });

        const t0 = new Date('2030-01-01T00:00:00Z');
        freezeClock(t0);
        await processAvailableJobs(failing);
        let job = await prisma.job.findFirstOrThrow();
        expect(job).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'SMTP down' });
        expect(job.runAt.getTime()).toBe(t0.getTime() + backoffMs(1));

        freezeClock(new Date(job.runAt.getTime() + 1));
        await processAvailableJobs(failing);
        job = await prisma.job.findFirstOrThrow();
        expect(job.attempts).toBe(2);

        freezeClock(new Date(job.runAt.getTime() + 1));
        await processAvailableJobs(failing);
        job = await prisma.job.findFirstOrThrow();
        expect(job).toMatchObject({ status: 'FAILED', attempts: 3 });
        expect([backoffMs(1), backoffMs(2), backoffMs(3), backoffMs(20)]).toEqual([15_000, 30_000, 60_000, 3_600_000]);
    });

    it('a job whose worker died (expired lease) is claimed again', async () => {
        await enqueue(prisma, 'email.send', email);
        await prisma.job.updateMany({
            data: { status: 'RUNNING', attempts: 1, lockedUntil: new Date(Date.now() - 1000) },
        });
        expect(await drainJobs()).toBe(1);
        expect((await prisma.job.findFirstOrThrow()).status).toBe('DONE');
    });

    it('concurrent workers never run the same job twice (SKIP LOCKED)', async () => {
        for (let i = 0; i < 40; i++) await enqueue(prisma, 'email.send', { ...email, subject: `#${i}` });
        const runs = new Map<string, number>();
        const counting: Handlers = {
            ...handlers,
            'email.send': async (e) => {
                runs.set(e.subject, (runs.get(e.subject) ?? 0) + 1);
                await new Promise((r) => setTimeout(r, 5));
            },
        };
        await Promise.all(Array.from({ length: 6 }, () => processAvailableJobs(counting, 10)));
        await Promise.all(Array.from({ length: 6 }, () => processAvailableJobs(counting, 10)));
        expect(runs.size).toBe(40);
        expect([...runs.values()].every((n) => n === 1)).toBe(true);
    });

    it('unknown job names fail instead of disappearing', async () => {
        await prisma.job.create({ data: { name: 'nope', payload: {}, maxAttempts: 1 } });
        await drainJobs();
        expect(await prisma.job.findFirstOrThrow()).toMatchObject({
            status: 'FAILED',
            lastError: 'No handler for job "nope"',
        });
    });
});
