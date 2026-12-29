import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';

afterAll(() => prisma.$disconnect());

describe('error model (P1-1)', () => {
    it('returns 404 with the standard error body for unknown routes', async () => {
        const res = await request(app).get('/nope');
        expect(res.status).toBe(404);
        expect(res.body).toEqual({
            error: { code: 'ROUTE_NOT_FOUND', message: 'Route GET /nope not found', requestId: expect.any(String) },
        });
    });

    it('returns 400 INVALID_JSON for a malformed body', async () => {
        const res = await request(app)
            .post('/api/v1/auth/login')
            .set('content-type', 'application/json')
            .send('{"email":');
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('INVALID_JSON');
    });

    it('echoes a well-formed X-Request-Id and generates one otherwise', async () => {
        const withId = await request(app).get('/nope').set('x-request-id', 'abc-123');
        expect(withId.headers['x-request-id']).toBe('abc-123');
        expect(withId.body.error.requestId).toBe('abc-123');

        const withoutId = await request(app).get('/nope').set('x-request-id', 'bad id with spaces');
        expect(withoutId.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });
});
