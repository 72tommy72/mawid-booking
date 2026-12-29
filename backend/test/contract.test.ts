/**
 * P3-5 — API contract: one success envelope, one error shape, never a secret.
 */
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { truncateAll } from './helpers/db';
import { bearer, DEFAULT_PASSWORD, makeCustomer } from './helpers/factories';
import { bookingScenario, freezeClock, mondayCairo, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    freezeClock();
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

const SECRET = /passwordHash|tokenHash|refreshToken|"password"/;
const ERROR_SHAPE = {
    error: expect.objectContaining({
        code: expect.stringMatching(/^[A-Z_]+$/),
        message: expect.any(String),
        requestId: expect.any(String),
    }),
};

describe('API contract (P3-5)', () => {
    it('every error uses { error: { code, message, details?, requestId } }', async () => {
        const { service, customer } = await bookingScenario();
        const responses = await Promise.all([
            request(app).get('/nope'), // 404 route
            request(app).get('/api/v1/me'), // 401
            request(app)
                .post('/api/v1/services')
                .set(...bearer(customer))
                .send({}), // 403
            request(app).get('/api/v1/services/3fa85f64-5717-4562-b3fc-2c963f66afa6'), // 404
            request(app)
                .post('/api/v1/bookings')
                .set(...bearer(customer))
                .send({ serviceId: 'x' }), // 400
            request(app)
                .post('/api/v1/bookings')
                .set(...bearer(customer))
                .send({ serviceId: service.id, startAt: mondayCairo('07:00') }), // 422
            request(app).post('/api/v1/auth/login').set('content-type', 'application/json').send('{bad'), // 400 json
        ]);
        expect(responses.map((r) => r.status)).toEqual([404, 401, 403, 404, 400, 422, 400]);
        for (const r of responses) {
            expect(r.body).toEqual(ERROR_SHAPE);
            expect(Object.keys(r.body)).toEqual(['error']);
            expect(r.body.error.requestId).toBe(r.headers['x-request-id']);
        }
    });

    it('validation errors list each field with its location', async () => {
        const customer = await makeCustomer();
        const res = await request(app)
            .post('/api/v1/bookings')
            .set(...bearer(customer))
            .send({ startAt: 'tomorrow' });
        expect(res.body.error.details).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ location: 'body', path: 'serviceId' }),
                expect.objectContaining({ location: 'body', path: 'startAt' }),
            ]),
        );
    });

    it('success bodies are { data } or { data, meta } and never contain secrets', async () => {
        const { service, customer, provider } = await bookingScenario();
        await makeCustomer({ email: 'x@example.com' });
        const created = await request(app)
            .post('/api/v1/bookings')
            .set(...bearer(customer))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        const responses = [
            created,
            await request(app).post('/api/v1/auth/login').send({ email: 'x@example.com', password: DEFAULT_PASSWORD }),
            await request(app)
                .get('/api/v1/me')
                .set(...bearer(customer)),
            await request(app).get('/api/v1/services'),
            await request(app).get(`/api/v1/services/${service.id}`),
            await request(app)
                .get('/api/v1/bookings')
                .set(...bearer(customer)),
            await request(app)
                .get(`/api/v1/bookings/${created.body.data.id}`)
                .set(...bearer(provider)),
            await request(app)
                .get(`/api/v1/bookings/${created.body.data.id}/events`)
                .set(...bearer(provider)),
            await request(app).get(`/api/v1/providers/${provider.id}/working-hours`),
        ];
        for (const r of responses) {
            expect(r.status).toBeLessThan(300);
            expect(['data', 'data,meta']).toContain(Object.keys(r.body).sort().join(','));
            expect(JSON.stringify(r.body)).not.toMatch(SECRET);
        }
    });

    it('every documented API operation uses the error schema for its error responses', async () => {
        const spec = (await request(app).get('/api-docs.json')).body;
        // the API contract covers /api/v1; the infrastructure probes (/health, /ready) have their own shape
        const apiPaths = Object.entries(spec.paths as Record<string, object>).filter(([path]) =>
            path.startsWith('/api/v1/'),
        );
        const operations = apiPaths.flatMap(([, p]) => Object.values(p)) as {
            responses: Record<string, unknown>;
        }[];
        expect(operations.length).toBeGreaterThan(25);
        for (const op of operations) {
            const errorCodes = Object.keys(op.responses).filter((s) => Number(s) >= 400);
            for (const code of errorCodes) {
                expect(JSON.stringify(op.responses[code])).toContain('#/components/schemas/ErrorResponse');
            }
        }
    });
});

describe('created resources (P4-2)', () => {
    it('201 responses carry a Location header', async () => {
        const { service, customer } = await bookingScenario();
        const res = await request(app)
            .post('/api/v1/bookings')
            .set(...bearer(customer))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        expect(res.status).toBe(201);
        expect(res.headers.location).toBe(`/api/v1/bookings/${res.body.data.id}`);
    });
});

describe('HTTP caching (P6-4)', () => {
    it('public catalog responses are cacheable and revalidate with ETag (304)', async () => {
        await bookingScenario();
        const first = await request(app).get('/api/v1/services');
        expect(first.headers['cache-control']).toBe('public, max-age=60');
        const etag = first.headers.etag;
        expect(etag).toBeDefined();
        const again = await request(app).get('/api/v1/services').set('If-None-Match', etag);
        expect(again.status).toBe(304);
    });

    it('personalized and write responses are never stored', async () => {
        const { customer, service } = await bookingScenario();
        expect(
            (
                await request(app)
                    .get('/api/v1/me')
                    .set(...bearer(customer))
            ).headers['cache-control'],
        ).toBe('private, no-store');
        // optional-auth route with a signed-in viewer
        expect(
            (
                await request(app)
                    .get(`/api/v1/services/${service.id}`)
                    .set(...bearer(customer))
            ).headers['cache-control'],
        ).toBe('private, no-store');
        const created = await request(app)
            .post('/api/v1/bookings')
            .set(...bearer(customer))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        expect(created.headers['cache-control']).toBe('private, no-store');
        expect((await request(app).get(`/api/v1/services/${service.id}/slots`)).headers['cache-control']).toBe(
            'no-cache',
        );
    });
});
