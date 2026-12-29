import { PrismaPg } from '@prisma/adapter-pg';
import express from 'express';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { PrismaClient } from '../src/generated/prisma/client';
import { createHealthRouter, databaseCheck } from '../src/modules/health/health.routes';
import { captureLogs, flushLogs } from './helpers/logs';

afterAll(() => prisma.$disconnect());

const probeApp = (options: Parameters<typeof createHealthRouter>[0]) => express().use(createHealthRouter(options));

describe('health probes (P8-3)', () => {
    it('GET /health answers without touching the database', async () => {
        const res = await request(probeApp({ checks: { database: () => Promise.reject(new Error('down')) } })).get(
            '/health',
        );
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'ok', uptimeSeconds: expect.any(Number) });
        expect(res.headers['cache-control']).toBe('no-store');
    });

    it('GET /ready is 200 when the real database answers', async () => {
        const res = await request(app).get('/ready');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'ready', checks: { database: 'up' } });
        expect(res.headers['cache-control']).toBe('no-store');
    });

    it('GET /ready is 503 when the database is unreachable', async () => {
        // a real client pointed at a port where nothing listens
        const unreachable = new PrismaClient({
            adapter: new PrismaPg({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:1/none' }),
        });
        try {
            const res = await request(probeApp({ checks: { database: databaseCheck(unreachable) } })).get('/ready');
            expect(res.status).toBe(503);
            expect(res.body).toEqual({ status: 'unavailable', checks: { database: 'down' } });
        } finally {
            await unreachable.$disconnect();
        }
    });

    it('GET /ready is 503 when a check hangs past the timeout', async () => {
        const started = Date.now();
        const res = await request(
            probeApp({ checks: { database: () => new Promise(() => undefined) }, timeoutMs: 100 }),
        ).get('/ready');
        expect(res.status).toBe(503);
        expect(res.body.checks).toEqual({ database: 'down' });
        expect(Date.now() - started).toBeLessThan(2000);
    });

    it('GET /ready is 503 while the process is shutting down, even with a healthy database', async () => {
        const res = await request(probeApp({ checks: { database: databaseCheck() }, isShuttingDown: () => true })).get(
            '/ready',
        );
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ status: 'unavailable', reason: 'shutting down', checks: { database: 'up' } });
    });

    it('probes stay out of the access log (rate limiting: see rate-limit.test.ts)', async () => {
        const logs = captureLogs();
        try {
            await request(app).get('/health');
            await request(app).get('/ready');
            await request(app).get('/api/v1/services');
            await flushLogs();
            const urls = logs.lines().map((l) => (l.req as { url?: string } | undefined)?.url);
            expect(urls).toContain('/api/v1/services');
            expect(urls).not.toContain('/health');
            expect(urls).not.toContain('/ready');
        } finally {
            logs.restore();
        }
    });

    it('are documented in the OpenAPI document', async () => {
        const spec = await request(app).get('/api-docs.json');
        expect(spec.body.paths['/health'].get).toBeDefined();
        expect(spec.body.paths['/ready'].get.responses['503']).toBeDefined();
    });
});
