import express from 'express';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { createGracefulShutdown } from '../src/core/shutdown';

/** A server with a slow endpoint, listening on an ephemeral port. */
async function startServer(slowMs: number) {
    const app = express();
    app.get('/slow', async (_req, res) => {
        await sleep(slowMs, undefined, { ref: false });
        res.json({ done: true });
    });
    app.get('/fast', (_req, res) => {
        res.json({ ok: true });
    });
    const server: Server = await new Promise((resolve) => {
        const s = app.listen(0, () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    return { server, url: `http://127.0.0.1:${port}` };
}

function get(url: string, agent?: http.Agent): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
        http.get(url, { agent }, (res) => {
            let body = '';
            res.on('data', (c: Buffer) => (body += c.toString()));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        }).on('error', reject);
    });
}

describe('graceful shutdown (P9-4)', () => {
    it('lets an in-flight request finish, then stops accepting and releases resources', async () => {
        const { server, url } = await startServer(300);
        const steps: string[] = [];
        const shutdown = createGracefulShutdown({
            server,
            drainDelayMs: 0,
            timeoutMs: 5000,
            beforeClose: () => steps.push('not ready'),
            afterClose: () => {
                steps.push('resources released');
                return Promise.resolve();
            },
        });

        const inFlight = get(`${url}/slow`);
        await sleep(50); // the request is being handled
        const done = shutdown('SIGTERM');

        const res = await inFlight;
        expect(res).toEqual({ status: 200, body: '{"done":true}' });
        expect(await done).toBe(0);
        expect(steps).toEqual(['not ready', 'resources released']);
        // a new connection (not a pooled keep-alive socket) proves the listener is closed
        await expect(get(`${url}/fast`, new http.Agent({ keepAlive: false }))).rejects.toThrow(/ECONNREFUSED/);
    });

    it('closes idle keep-alive connections instead of waiting for them', async () => {
        const { server, url } = await startServer(0);
        const agent = new http.Agent({ keepAlive: true });
        try {
            expect((await get(`${url}/fast`, agent)).status).toBe(200); // leaves an idle socket open
            const started = Date.now();
            const code = await createGracefulShutdown({ server, drainDelayMs: 0, timeoutMs: 5000 })('SIGTERM');
            expect(code).toBe(0);
            expect(Date.now() - started).toBeLessThan(1000);
        } finally {
            agent.destroy();
        }
    });

    it('cuts connections that are still busy after the timeout and reports a non-zero exit code', async () => {
        const { server, url } = await startServer(10_000);
        const inFlight = get(`${url}/slow`).catch((err: Error) => err.message);
        await sleep(50);
        const started = Date.now();
        const code = await createGracefulShutdown({ server, drainDelayMs: 0, timeoutMs: 200 })('SIGTERM');
        expect(code).toBe(1);
        expect(Date.now() - started).toBeLessThan(2000);
        expect(await inFlight).toEqual(expect.stringMatching(/socket hang up|ECONNRESET/));
    });

    it('waits the drain delay with readiness already failing, and is idempotent', async () => {
        const { server, url } = await startServer(0);
        let ready = true;
        const shutdown = createGracefulShutdown({
            server,
            drainDelayMs: 200,
            timeoutMs: 5000,
            beforeClose: () => {
                ready = false;
            },
        });
        const first = shutdown('SIGTERM');
        const second = shutdown('SIGINT');
        await sleep(50);
        expect(ready).toBe(false);
        expect((await get(`${url}/fast`)).status).toBe(200); // still accepting during the drain delay
        expect(await first).toBe(0);
        expect(second).toBe(first);
    });

    it('exits with 1 when releasing resources fails', async () => {
        const { server } = await startServer(0);
        const code = await createGracefulShutdown({
            server,
            drainDelayMs: 0,
            timeoutMs: 1000,
            afterClose: () => Promise.reject(new Error('pool close failed')),
        })('SIGTERM');
        expect(code).toBe(1);
    });
});
