import * as Sentry from '@sentry/node';
import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { AppError, ConflictError, ValidationError } from '../src/core/errors';
import { errorHandler } from '../src/core/error-handler';
import { closeErrorReporting, flushErrorReports, initErrorReporting, reportError } from '../src/core/error-reporting';
import { requestId } from '../src/core/request-id';
import { prisma } from '../src/core/prisma';
import { enqueue } from '../src/jobs/queue';
import { processAvailableJobs, type Handlers } from '../src/jobs/runner';
import { truncateAll } from './helpers/db';
import { captureLogs } from './helpers/logs';

/** A Sentry transport that keeps envelopes in memory instead of sending them. */
function memoryTransport() {
    const envelopes: string[] = [];
    const transport: Sentry.NodeOptions['transport'] = (options) =>
        Sentry.createTransport(options, (req) => {
            envelopes.push(typeof req.body === 'string' ? req.body : Buffer.from(req.body).toString('utf8'));
            return Promise.resolve({ statusCode: 200 });
        });
    /** Error events only (not client reports / sessions), parsed. */
    const events = () =>
        envelopes.flatMap((env) => {
            const lines = env.split('\n');
            const out: Record<string, unknown>[] = [];
            for (let i = 1; i + 1 < lines.length; i += 2) {
                const header = JSON.parse(lines[i]) as { type: string };
                if (header.type === 'event') out.push(JSON.parse(lines[i + 1]) as Record<string, unknown>);
            }
            return out;
        });
    return { transport, events };
}

const DSN = 'https://public@o0.ingest.sentry.io/1';

/**
 * The SDK tries to register Node module hooks for tracing when a client is created; inside Jest's
 * module sandbox that fails with a console warning. Tracing is not used, so silence just that.
 */
function initSentry(component: 'api' | 'worker', transport: Sentry.NodeOptions['transport']) {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
        return initErrorReporting(component, { dsn: DSN, transport });
    } finally {
        warn.mockRestore();
    }
}

function appThatThrows(err: unknown) {
    const app = express();
    app.use(requestId);
    app.use((req, _res, next) => {
        req.user = { id: 'user-1', role: 'CUSTOMER' };
        next();
    });
    app.post('/boom', () => {
        throw err;
    });
    app.use(errorHandler);
    return app;
}

afterEach(() => closeErrorReporting());
afterAll(() => prisma.$disconnect());

describe('unexpected errors (P8-2)', () => {
    it('answers with a safe body and logs the stack under the request id', async () => {
        const logs = captureLogs();
        try {
            const res = await request(appThatThrows(new Error('connection string leaked: secret-value')))
                .post('/boom')
                .set('X-Request-Id', 'req-500')
                .send({ password: 'hunter2' });
            expect(res.status).toBe(500);
            expect(res.body).toEqual({
                error: { code: 'INTERNAL_ERROR', message: 'Internal server error', requestId: 'req-500' },
            });
            expect(JSON.stringify(res.body)).not.toContain('secret-value');

            const line = logs.lines().find((l) => l.msg === 'unhandled error');
            expect(line).toMatchObject({
                level: 'error',
                requestId: 'req-500',
                userId: 'user-1',
                method: 'POST',
                path: '/boom',
                err: { type: 'Error', message: 'connection string leaked: secret-value' },
            });
            expect((line?.err as { stack: string }).stack).toContain('error-reporting.test.ts');
            expect(logs.raw()).not.toContain('hunter2');
        } finally {
            logs.restore();
        }
    });

    it('reports to Sentry with the request id and user id, and nothing from the request itself', async () => {
        const sentry = memoryTransport();
        expect(initSentry('api', sentry.transport)).toBe(true);
        const secret = randomUUID(); // generated, so it can't appear in the captured source lines

        await request(appThatThrows(new Error('kaboom')))
            .post('/boom')
            .set('X-Request-Id', 'req-sentry')
            .set('Authorization', `Bearer ${secret}`)
            .set('Cookie', `refresh_token=${secret}`)
            .send({ password: secret });
        await flushErrorReports();

        const [event] = sentry.events();
        expect(event).toBeDefined();
        expect(JSON.stringify(event.exception)).toContain('kaboom');
        expect(event.tags).toMatchObject({ requestId: 'req-sentry', component: 'api' });
        expect(event.user).toEqual({ id: 'user-1' });
        expect(event.contexts).toMatchObject({ context: { method: 'POST', path: '/boom' } });
        expect(event.environment).toBe('test');
        expect(event.request).toBeUndefined();
        expect(JSON.stringify(event)).not.toContain(secret);
    });

    it('does not report expected errors: validation, conflicts, or a busy database', async () => {
        const sentry = memoryTransport();
        initSentry('api', sentry.transport);

        const expected = [
            new ValidationError([{ path: 'x', message: 'bad' }]),
            new ConflictError('taken', 'SLOT_TAKEN'),
            new AppError(503, 'SERVICE_BUSY', 'busy'),
        ];
        for (const err of expected) {
            const res = await request(appThatThrows(err)).post('/boom');
            expect(res.status).toBe(err.status);
        }
        const busy = await request(appThatThrows(new AppError(503, 'SERVICE_BUSY', 'busy'))).post('/boom');
        expect(busy.headers['retry-after']).toBe('1');
        await flushErrorReports();
        expect(sentry.events()).toHaveLength(0);
    });

    it('does nothing with Sentry when no DSN is configured', () => {
        expect(initErrorReporting('api')).toBe(false);
        expect(() => reportError(new Error('only logged'))).not.toThrow();
    });
});

describe('background failures', () => {
    beforeEach(() => truncateAll());

    it('reports a dead-lettered job, but not a job that will be retried', async () => {
        const sentry = memoryTransport();
        initSentry('worker', sentry.transport);
        const failing = {
            'email.send': () => Promise.reject(new Error('smtp is down')),
            'booking.notify': () => Promise.resolve(),
        } as unknown as Handlers;

        await enqueue(prisma, 'email.send', { to: 'a@example.com', subject: 's', html: 'h', text: 't' });
        await enqueue(
            prisma,
            'email.send',
            { to: 'b@example.com', subject: 's', html: 'h', text: 't' },
            {
                maxAttempts: 1,
            },
        );
        await processAvailableJobs(failing, 10);
        await flushErrorReports();

        const events = sentry.events();
        expect(events).toHaveLength(1);
        expect(JSON.stringify(events[0].exception)).toContain('smtp is down');
        expect(events[0].tags).toMatchObject({ component: 'worker' });
        expect(JSON.stringify(events[0].contexts)).toContain('email.send');
    });
});
