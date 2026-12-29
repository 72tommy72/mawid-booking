import { Router } from 'express';
import { z } from 'zod';
import { registry } from '../../core/openapi';
import { prisma } from '../../core/prisma';

/**
 * Liveness and readiness probes for Docker, Kubernetes and reverse proxies.
 *
 * - `GET /health` — the process is up and serving HTTP. Never touches dependencies, so a slow
 *   database doesn't get a healthy container killed and restarted.
 * - `GET /ready` — the instance can do useful work: the database answers within the timeout and
 *   the process isn't shutting down. A load balancer should only route traffic to ready instances.
 *
 * Both answer outside the rate limiter and are not written to the access log.
 */

export type Check = () => Promise<unknown>;

export interface HealthOptions {
    /** Named dependency checks; each must settle within `timeoutMs`. */
    checks?: Record<string, Check>;
    timeoutMs?: number;
    /** Defaults to the process-wide flag set by `markShuttingDown`. */
    isShuttingDown?: () => boolean;
}

let shuttingDown = false;

/** Called on SIGTERM: readiness fails at once so traffic drains before the server closes. */
export function markShuttingDown(): void {
    shuttingDown = true;
}

export const databaseCheck =
    (client: { $queryRaw: typeof prisma.$queryRaw } = prisma): Check =>
    () =>
        client.$queryRaw`SELECT 1`;

function withTimeout(check: Check, ms: number): Promise<'up' | 'down'> {
    return new Promise((resolve) => {
        const timer = setTimeout(() => resolve('down'), ms);
        check().then(
            () => {
                clearTimeout(timer);
                resolve('up');
            },
            () => {
                clearTimeout(timer);
                resolve('down');
            },
        );
    });
}

const startedAt = Date.now();

export function createHealthRouter({
    checks = { database: databaseCheck() },
    timeoutMs = 2000,
    isShuttingDown = () => shuttingDown,
}: HealthOptions = {}) {
    const router = Router();

    router.get('/health', (_req, res) => {
        res.set('Cache-Control', 'no-store');
        res.json({ status: 'ok', uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) });
    });

    router.get('/ready', async (_req, res) => {
        const results = await Promise.all(
            Object.entries(checks).map(async ([name, check]) => [name, await withTimeout(check, timeoutMs)] as const),
        );
        const status: Record<string, 'up' | 'down'> = Object.fromEntries(results);
        const draining = isShuttingDown();
        const ready = !draining && results.every(([, r]) => r === 'up');
        res.set('Cache-Control', 'no-store');
        res.status(ready ? 200 : 503).json({
            status: ready ? 'ready' : 'unavailable',
            ...(draining ? { reason: 'shutting down' } : {}),
            checks: status,
        });
    });

    return router;
}

// ---- OpenAPI -------------------------------------------------------------------------------

const HealthSchema = z
    .object({ status: z.literal('ok'), uptimeSeconds: z.number().int() })
    .meta({ id: 'HealthStatus' });
const ReadySchema = z
    .object({
        status: z.enum(['ready', 'unavailable']),
        reason: z.string().optional(),
        checks: z.record(z.string(), z.enum(['up', 'down'])).meta({ example: { database: 'up' } }),
    })
    .meta({ id: 'ReadinessStatus' });

registry.registerPath({
    method: 'get',
    path: '/health',
    tags: ['System'],
    summary: 'Liveness probe',
    description: 'The process is up. Does not check dependencies.',
    responses: { 200: { description: 'Alive', content: { 'application/json': { schema: HealthSchema } } } },
});

registry.registerPath({
    method: 'get',
    path: '/ready',
    tags: ['System'],
    summary: 'Readiness probe',
    description: 'The database answers and the instance is not shutting down.',
    responses: {
        200: { description: 'Ready', content: { 'application/json': { schema: ReadySchema } } },
        503: { description: 'Not ready', content: { 'application/json': { schema: ReadySchema } } },
    },
});
