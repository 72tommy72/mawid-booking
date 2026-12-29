import express from 'express';
import rateLimit from 'express-rate-limit';
import request from 'supertest';
import { closeRedis, redisClient, redisConnected, RedisStore, type RedisLike } from '../src/core/rate-limit-store';

/**
 * Shared rate-limit counters. Against a real Redis when TEST_REDIS_URL is set (CI runs one);
 * the fail-open behaviour is checked with a client that always fails.
 */
const url = process.env.TEST_REDIS_URL;
const withRedis = url ? describe : describe.skip;

afterAll(() => closeRedis());

function limitedApp(store: RedisStore, limit = 2) {
    const app = express();
    app.set('trust proxy', 0);
    app.use(rateLimit({ windowMs: 60_000, limit, store, passOnStoreError: true, standardHeaders: 'draft-8' }));
    app.get('/', (_req, res) => {
        res.json({ ok: true });
    });
    return app;
}

withRedis('Redis rate-limit store', () => {
    const prefix = `rl:test:${Date.now()}:`;
    beforeAll(async () => {
        redisClient(url!);
        await redisConnected();
    });

    it('counts hits atomically with a window that expires', async () => {
        const store = new RedisStore(redisClient(url!), prefix);
        store.init({ windowMs: 1_000 } as never);
        const first = await store.increment('1.2.3.4');
        const second = await store.increment('1.2.3.4');
        expect([first.totalHits, second.totalHits]).toEqual([1, 2]);
        const left = second.resetTime!.getTime() - Date.now();
        expect(left).toBeGreaterThan(0);
        expect(left).toBeLessThanOrEqual(1_000);
        await store.decrement('1.2.3.4');
        expect((await store.increment('1.2.3.4')).totalHits).toBe(2);
        await store.resetKey('1.2.3.4');
        expect((await store.increment('1.2.3.4')).totalHits).toBe(1);
        await new Promise((r) => setTimeout(r, 1_100));
        expect((await store.increment('1.2.3.4')).totalHits).toBe(1); // a new window
    });

    it('two API instances share the limit', async () => {
        const shared = `${prefix}shared:`;
        const a = limitedApp(new RedisStore(redisClient(url!), shared));
        const b = limitedApp(new RedisStore(redisClient(url!), shared));
        expect((await request(a).get('/')).status).toBe(200);
        expect((await request(b).get('/')).status).toBe(200);
        const third = await request(a).get('/');
        expect(third.status).toBe(429);
        expect(third.headers['ratelimit']).toContain('r=0');
    });
});

describe('Redis store failure', () => {
    it('lets requests through when Redis is unreachable', async () => {
        const down: RedisLike = {
            eval: () => Promise.reject(new Error('ECONNREFUSED')),
            decr: () => Promise.reject(new Error('ECONNREFUSED')),
            del: () => Promise.reject(new Error('ECONNREFUSED')),
        };
        const app = limitedApp(new RedisStore(down, 'rl:down:'), 1);
        for (let i = 0; i < 3; i++) expect((await request(app).get('/')).status).toBe(200);
    });

    it('does not hold requests when Redis never answers', async () => {
        const hanging: RedisLike = {
            eval: () => new Promise(() => undefined),
            decr: () => new Promise(() => undefined),
            del: () => new Promise(() => undefined),
        };
        const app = limitedApp(new RedisStore(hanging, 'rl:hang:', 50), 1);
        const started = Date.now();
        expect((await request(app).get('/')).status).toBe(200);
        expect(Date.now() - started).toBeLessThan(2_000);
    });

    it('a real client with Redis unreachable fails fast instead of queueing', async () => {
        await closeRedis();
        const store = new RedisStore(redisClient('redis://127.0.0.1:1'), 'rl:offline:');
        const app = limitedApp(store, 1);
        const started = Date.now();
        expect((await request(app).get('/')).status).toBe(200);
        expect(Date.now() - started).toBeLessThan(2_000);
        await closeRedis();
    });
});
