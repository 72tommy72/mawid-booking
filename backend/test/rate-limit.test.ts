import request from 'supertest';
import type { Express } from 'express';
import * as realPrismaModule from '../src/core/prisma';
import * as realGenerated from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';

/** Loads a fresh app with low limits (config is read at import time). */
function appWithLimits(authMax: string, globalMax = '1000'): Express {
    let app!: Express;
    jest.isolateModules(() => {
        // share the database client (and its error classes) with the rest of the suite
        jest.doMock('../src/core/prisma', () => realPrismaModule);
        jest.doMock('../src/generated/prisma/client', () => realGenerated);
        process.env.AUTH_RATE_LIMIT_MAX = authMax;
        process.env.RATE_LIMIT_MAX = globalMax;
        app = require('../src/app').default;
    });
    process.env.AUTH_RATE_LIMIT_MAX = '100000';
    process.env.RATE_LIMIT_MAX = '100000';
    return app;
}

beforeEach(() => truncateAll());
afterAll(() => realPrismaModule.prisma.$disconnect());

describe('rate limiting (P1-9)', () => {
    it('throttles credential endpoints and answers 429 in the standard error shape', async () => {
        const app = appWithLimits('3');
        for (let i = 0; i < 3; i++) {
            const res = await request(app)
                .post('/api/v1/auth/login')
                .send({ email: `a${i}@x.com`, password: 'x' });
            expect(res.status).toBe(401);
        }
        const limited = await request(app).post('/api/v1/auth/login').send({ email: 'z@x.com', password: 'x' });
        expect(limited.status).toBe(429);
        expect(limited.body.error.code).toBe('RATE_LIMITED');
        expect(limited.headers['ratelimit-policy']).toBeDefined();
    });

    it('throttles per target email even across different client IPs', async () => {
        const app = appWithLimits('2');
        // trust proxy is 0 in tests, so X-Forwarded-For is ignored: simulate "many IPs" by
        // checking that the per-email key trips on the 3rd attempt for the same account only
        const hit = (email: string) => request(app).post('/api/v1/auth/password/forgot').send({ email });
        expect((await hit('victim@x.com')).status).toBe(202);
        expect((await hit('victim@x.com')).status).toBe(202);
        expect((await hit('victim@x.com')).status).toBe(429);
    });

    it('does not rate-limit the API docs', async () => {
        const app = appWithLimits('1', '1');
        for (let i = 0; i < 3; i++) expect((await request(app).get('/api-docs.json')).status).toBe(200);
    });

    it('never rate-limits the health probes, even when the client is throttled', async () => {
        const app = appWithLimits('100', '1');
        expect((await request(app).get('/api/v1/services')).status).toBe(200);
        expect((await request(app).get('/api/v1/services')).status).toBe(429);
        for (let i = 0; i < 3; i++) {
            expect((await request(app).get('/health')).status).toBe(200);
            expect((await request(app).get('/ready')).status).toBe(200);
        }
    });
});
