import { timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import client from 'prom-client';
import { AppError } from './errors';
import { prisma } from './prisma';

/**
 * Prometheus metrics. One registry per process; the API exposes it on GET /metrics.
 *
 * Label values are always bounded: routes are the declared templates (`/api/v1/bookings/:id`),
 * never raw URLs, and outcomes are error codes from a fixed set.
 */
export const metricsRegistry = new client.Registry();
metricsRegistry.setDefaultLabels({ service: 'booking-api' });
client.collectDefaultMetrics({ register: metricsRegistry });

const httpDuration = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request latency by route template, method and status code',
    labelNames: ['method', 'route', 'status_code'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [metricsRegistry],
});

export const bookingCreateTotal = new client.Counter({
    name: 'booking_create_total',
    help: 'Booking attempts by outcome: "created" or the error code (SLOT_TAKEN, CUSTOMER_OVERLAP, …)',
    labelNames: ['outcome'] as const,
    registers: [metricsRegistry],
});

export const bookingTransitionsTotal = new client.Counter({
    name: 'booking_transitions_total',
    help: 'Committed booking state changes by command and actor kind',
    labelNames: ['command', 'actor'] as const,
    registers: [metricsRegistry],
});

// Queue depth is read from the database at scrape time, so the API reports the outbox even
// though the worker processes it (and several workers don't double count).
new client.Gauge({
    name: 'jobs_outstanding',
    help: 'Jobs in the outbox that are not done, by status',
    labelNames: ['status'] as const,
    registers: [metricsRegistry],
    async collect() {
        const rows = await prisma.$queryRaw<{ status: string; n: bigint }[]>`
            SELECT status::text AS status, count(*) AS n FROM "Job" WHERE status <> 'DONE' GROUP BY status`;
        this.reset();
        for (const s of ['PENDING', 'RUNNING', 'FAILED']) this.set({ status: s }, 0);
        for (const r of rows) this.set({ status: r.status }, Number(r.n));
    },
});

new client.Gauge({
    name: 'jobs_oldest_pending_age_seconds',
    help: 'Age of the oldest due job still waiting (0 when none): a growing value means the worker is behind',
    registers: [metricsRegistry],
    async collect() {
        const [row] = await prisma.$queryRaw<{ age: number | null }[]>`
            SELECT EXTRACT(EPOCH FROM (now() - min("runAt")))::float8 AS age
            FROM "Job" WHERE status = 'PENDING' AND "runAt" <= now()`;
        this.set(Math.max(0, row?.age ?? 0));
    },
});

/** The outcome label for an operation that threw: its error code, or ERROR for unexpected failures. */
export const outcomeOf = (err: unknown): string => (err instanceof AppError ? err.code : 'ERROR');

/** Runs `fn` and counts its outcome on `counter` ("created" on success). */
export async function countOutcome<T>(counter: client.Counter<'outcome'>, fn: () => Promise<T>): Promise<T> {
    try {
        const result = await fn();
        counter.inc({ outcome: 'created' });
        return result;
    } catch (err) {
        counter.inc({ outcome: outcomeOf(err) });
        throw err;
    }
}

/** Records the latency of every request under its route template (set by the route builder). */
export const httpMetrics: RequestHandler = (req, res, next) => {
    const end = httpDuration.startTimer();
    res.on('finish', () => {
        const route = (res.locals.route as string | undefined) ?? 'unmatched';
        end({ method: req.method, route, status_code: String(res.statusCode) });
    });
    next();
};

function sameToken(given: string, expected: string): boolean {
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * GET /metrics in the Prometheus text format.
 * With a token configured the scraper must send `Authorization: Bearer <token>`; without one the
 * endpoint only exists outside production (it would otherwise publish business volumes).
 */
export function metricsEndpoint(opts: { token?: string; production: boolean }): RequestHandler {
    return (req, res, next) => {
        if (!opts.token && opts.production) return next(); // → 404
        if (opts.token) {
            const header = req.get('authorization') ?? '';
            const given = header.startsWith('Bearer ') ? header.slice(7) : '';
            if (!sameToken(given, opts.token)) {
                res.status(401).set('WWW-Authenticate', 'Bearer').end();
                return;
            }
        }
        metricsRegistry
            .metrics()
            .then((body) => {
                res.set('Content-Type', metricsRegistry.contentType);
                res.set('Cache-Control', 'no-store');
                res.send(body);
            })
            .catch(next);
    };
}
