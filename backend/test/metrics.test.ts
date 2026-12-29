import express from 'express';
import request from 'supertest';
import app from '../src/app';
import { metricsEndpoint, metricsRegistry } from '../src/core/metrics';
import { prisma } from '../src/core/prisma';
import { enqueue } from '../src/jobs/queue';
import { truncateAll } from './helpers/db';
import { bearer, makeCustomer } from './helpers/factories';
import { bookingScenario, freezeClock, mondayCairo, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    freezeClock();
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

/** Current value of one series, e.g. value('booking_create_total', { outcome: 'created' }). */
async function value(name: string, labels: Record<string, string> = {}): Promise<number> {
    const metric = metricsRegistry.getSingleMetric(name);
    if (!metric) throw new Error(`no metric ${name}`);
    const { values } = await metric.get();
    const match = values.find((v) =>
        Object.entries(labels).every(([k, l]) => String((v.labels as Record<string, unknown>)[k]) === l),
    );
    return match?.value ?? 0;
}

describe('metrics (P8-4)', () => {
    it('GET /metrics serves the Prometheus text format with process and HTTP metrics', async () => {
        await request(app).get('/api/v1/services');
        const res = await request(app).get('/metrics');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/^text\/plain/);
        expect(res.text).toContain('process_cpu_user_seconds_total');
        expect(res.text).toMatch(
            /http_request_duration_seconds_count\{service="booking-api",method="GET",route="\/api\/v1\/services",status_code="200"\} \d+/,
        );
    });

    it('labels requests by route template, never by raw URL', async () => {
        const id = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
        await request(app).get(`/api/v1/services/${id}`);
        await request(app).get('/definitely/not/a/route');
        const text = (await request(app).get('/metrics')).text;
        expect(text).toContain('route="/api/v1/services/:id",status_code="404"');
        expect(text).toContain('route="unmatched",status_code="404"');
        expect(text).not.toContain(id);
        expect(text).not.toContain('/definitely/not/a/route');
    });

    it('counts booking attempts by outcome and state changes by command', async () => {
        const { service, customer, provider } = await bookingScenario({ autoConfirm: false });
        const other = await makeCustomer();
        const created0 = await value('booking_create_total', { outcome: 'created' });
        const taken0 = await value('booking_create_total', { outcome: 'SLOT_TAKEN' });
        const confirmed0 = await value('booking_transitions_total', { command: 'confirm', actor: 'provider' });

        const first = await request(app)
            .post('/api/v1/bookings')
            .set(...bearer(customer))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        expect(first.status).toBe(201);
        const second = await request(app)
            .post('/api/v1/bookings')
            .set(...bearer(other))
            .send({ serviceId: service.id, startAt: mondayCairo('10:00') });
        expect(second.status).toBe(409);
        const confirm = await request(app)
            .post(`/api/v1/bookings/${first.body.data.id}/confirm`)
            .set(...bearer(provider));
        expect(confirm.status).toBe(200);

        expect(await value('booking_create_total', { outcome: 'created' })).toBe(created0 + 1);
        expect(await value('booking_create_total', { outcome: 'SLOT_TAKEN' })).toBe(taken0 + 1);
        expect(await value('booking_transitions_total', { command: 'confirm', actor: 'provider' })).toBe(
            confirmed0 + 1,
        );
    });

    it('reports the outbox backlog read from the database at scrape time', async () => {
        await enqueue(prisma, 'email.send', { to: 'a@example.com', subject: 's', html: 'h', text: 't' });
        await enqueue(prisma, 'email.send', { to: 'b@example.com', subject: 's', html: 'h', text: 't' });
        await prisma.job.updateMany({ data: { runAt: new Date(Date.now() - 60_000) } });
        const text = (await request(app).get('/metrics')).text;
        expect(text).toMatch(/jobs_outstanding\{status="PENDING",service="booking-api"\} 2/);
        expect(text).toMatch(/jobs_outstanding\{status="FAILED",service="booking-api"\} 0/);
        const age = Number(/jobs_oldest_pending_age_seconds\{[^}]*\} ([\d.]+)/.exec(text)?.[1]);
        expect(age).toBeGreaterThanOrEqual(59);
    });
});

describe('metrics endpoint access', () => {
    const TOKEN = 'metrics-token-0123456789';
    const withEndpoint = (opts: Parameters<typeof metricsEndpoint>[0]) =>
        express()
            .get('/metrics', metricsEndpoint(opts))
            .use((_req, res) => {
                res.status(404).end();
            });

    it('requires the bearer token when one is configured', async () => {
        const server = withEndpoint({ token: TOKEN, production: true });
        expect((await request(server).get('/metrics')).status).toBe(401);
        expect((await request(server).get('/metrics').set('Authorization', 'Bearer wrong-token')).status).toBe(401);
        const ok = await request(server).get('/metrics').set('Authorization', `Bearer ${TOKEN}`);
        expect(ok.status).toBe(200);
        expect(ok.text).toContain('http_request_duration_seconds');
    });

    it('does not exist in production without a token', async () => {
        expect((await request(withEndpoint({ production: true })).get('/metrics')).status).toBe(404);
    });

    it('is open outside production when no token is configured', async () => {
        expect((await request(withEndpoint({ production: false })).get('/metrics')).status).toBe(200);
    });
});
