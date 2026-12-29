import request from 'supertest';
import app from '../src/app';
import { config } from '../src/config/env';
import { prisma } from '../src/core/prisma';

afterAll(() => prisma.$disconnect());

describe('CORS (P1-10)', () => {
    it('allows configured origins with credentials', async () => {
        const origin = config.corsOrigins[0];
        const res = await request(app)
            .options('/api/v1/auth/login')
            .set('Origin', origin)
            .set('Access-Control-Request-Method', 'POST');
        expect(res.headers['access-control-allow-origin']).toBe(origin);
        expect(res.headers['access-control-allow-credentials']).toBe('true');
    });

    it('does not allow other origins', async () => {
        const res = await request(app).get('/api/v1/services').set('Origin', 'https://evil.example');
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('sets security headers (helmet)', async () => {
        const res = await request(app).get('/api/v1/services');
        expect(res.headers['x-content-type-options']).toBe('nosniff');
        expect(res.headers['x-powered-by']).toBeUndefined();
    });
});
