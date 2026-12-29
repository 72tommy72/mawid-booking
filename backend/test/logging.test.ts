import { Writable } from 'node:stream';
import request from 'supertest';
import app from '../src/app';
import { config } from '../src/config/env';
import { createLogger } from '../src/core/logger';
import { LocalStorage } from '../src/media/storage';
import { prisma } from '../src/core/prisma';
import { truncateAll } from './helpers/db';
import { bearer, DEFAULT_PASSWORD, makeCustomer } from './helpers/factories';
import { captureLogs, flushLogs, type LogLine } from './helpers/logs';

beforeEach(() => truncateAll());
afterAll(() => prisma.$disconnect());

function memoryLogger() {
    const out: string[] = [];
    const stream = new Writable({
        write(chunk: Buffer, _enc, cb) {
            out.push(chunk.toString());
            cb();
        },
    });
    return { log: createLogger('info', stream), lines: () => out.map((l) => JSON.parse(l) as LogLine) };
}

const accessLine = (lines: LogLine[], url: string) =>
    lines.find((l) => (l.req as { url?: string } | undefined)?.url === url);

describe('logger', () => {
    it('writes one JSON object per line with level label, time and service', () => {
        const m = memoryLogger();
        m.log.info({ bookingId: 'b1' }, 'hello');
        const [line] = m.lines();
        expect(line).toMatchObject({ level: 'info', msg: 'hello', bookingId: 'b1', service: 'booking-api' });
        expect(typeof line.time).toBe('string');
    });

    it('redacts credentials wherever they appear in a log object', () => {
        const m = memoryLogger();
        m.log.info(
            {
                password: 'p1',
                token: 't1',
                user: { passwordHash: 'h1', refreshToken: 'r1' },
                body: { newPassword: 'p2', currentPassword: 'p3', accessToken: 'a1' },
                req: { headers: { authorization: 'Bearer x', cookie: 'refresh_token=y' } },
            },
            'secrets',
        );
        const raw = JSON.stringify(m.lines()[0]);
        for (const secret of ['p1', 't1', 'h1', 'r1', 'p2', 'p3', 'a1', 'Bearer x', 'refresh_token=y']) {
            expect(raw).not.toContain(`"${secret}"`);
        }
        expect(raw).toContain('[REDACTED]');
    });

    it('serializes errors with type, message and stack', () => {
        const m = memoryLogger();
        m.log.error({ err: new TypeError('boom') }, 'failed');
        const err = m.lines()[0].err as { type: string; message: string; stack: string };
        expect(err).toMatchObject({ type: 'TypeError', message: 'boom' });
        expect(err.stack).toContain('TypeError: boom');
    });
});

describe('access log', () => {
    it('logs each request with the same request id the client receives', async () => {
        const logs = captureLogs();
        try {
            const res = await request(app).get('/api/v1/services').set('X-Request-Id', 'trace-abc-123');
            await flushLogs();
            expect(res.headers['x-request-id']).toBe('trace-abc-123');
            const line = accessLine(logs.lines(), '/api/v1/services');
            expect(line).toMatchObject({
                level: 'info',
                req: { id: 'trace-abc-123', method: 'GET', url: '/api/v1/services' },
                res: { statusCode: 200 },
            });
            expect(typeof line?.responseTime).toBe('number');
        } finally {
            logs.restore();
        }
    });

    it('generates an id when the client sends none (or an unsafe one) and logs that id', async () => {
        const logs = captureLogs();
        try {
            const res = await request(app).get('/api/v1/services').set('X-Request-Id', 'bad id with spaces');
            await flushLogs();
            const id = res.headers['x-request-id'];
            expect(id).toMatch(/^[0-9a-f-]{36}$/);
            expect(accessLine(logs.lines(), '/api/v1/services')?.req).toMatchObject({ id });
        } finally {
            logs.restore();
        }
    });

    it('never logs headers, bearer tokens, cookies, passwords or the refresh token', async () => {
        const user = await makeCustomer({ email: 'log@example.com' });
        const logs = captureLogs('trace');
        try {
            const login = await request(app)
                .post('/api/v1/auth/login')
                .send({ email: 'log@example.com', password: DEFAULT_PASSWORD });
            expect(login.status).toBe(200);
            const setCookie = String(login.headers['set-cookie']);
            const refresh = /refresh_token=([^;]+)/.exec(setCookie)?.[1] ?? '';
            expect(refresh.length).toBeGreaterThan(10);

            const [h, v] = bearer(user);
            await request(app).get('/api/v1/me').set(h, v).set('Cookie', `refresh_token=${refresh}`);
            await flushLogs();

            const raw = logs.raw();
            expect(raw).toContain('/api/v1/me');
            expect(raw).not.toContain(DEFAULT_PASSWORD);
            expect(raw).not.toContain(refresh);
            expect(raw).not.toContain(v.replace('Bearer ', ''));
            expect(raw).not.toContain(login.body.data.accessToken as string);
            expect(raw).not.toMatch(/"headers"/);
        } finally {
            logs.restore();
        }
    });

    it('tags authenticated requests with the user id', async () => {
        const user = await makeCustomer();
        const logs = captureLogs();
        try {
            await request(app)
                .get('/api/v1/me')
                .set(...bearer(user));
            await flushLogs();
            expect(accessLine(logs.lines(), '/api/v1/me')).toMatchObject({ userId: user.id });
        } finally {
            logs.restore();
        }
    });

    it('logs image requests only when they fail', async () => {
        const key = `services/logging-test/${Date.now()}.webp`;
        await new LocalStorage(config.media.dir).put(key, Buffer.from('RIFF0000WEBP'), 'image/webp');
        const logs = captureLogs();
        try {
            expect((await request(app).get(`/media/${key}`)).status).toBe(200);
            expect((await request(app).get('/media/services/logging-test/missing.webp')).status).toBe(404);
            await flushLogs();
            const media = logs
                .lines()
                .filter((l) => String((l.req as { url?: string } | undefined)?.url).includes('logging-test'));
            expect(media).toHaveLength(1);
            expect(media[0]).toMatchObject({ level: 'warn', res: { statusCode: 404 } });
        } finally {
            logs.restore();
        }
    });

    it('keeps calendar feed secrets out of the log', async () => {
        const secret = 'A'.repeat(20) + 'b'.repeat(23);
        const logs = captureLogs();
        try {
            expect((await request(app).get(`/api/v1/calendar/${secret}.ics`)).status).toBe(404);
            await flushLogs();
            expect(logs.raw()).not.toContain(secret);
            expect(accessLine(logs.lines(), '/api/v1/calendar/[redacted]')).toMatchObject({
                msg: 'GET /api/v1/calendar/[redacted] 404',
                res: { statusCode: 404 },
            });
        } finally {
            logs.restore();
        }
    });

    it('logs client errors at warn level', async () => {
        const logs = captureLogs();
        try {
            await request(app).get('/api/v1/nope');
            await flushLogs();
            expect(accessLine(logs.lines(), '/api/v1/nope')).toMatchObject({
                level: 'warn',
                res: { statusCode: 404 },
            });
        } finally {
            logs.restore();
        }
    });
});
