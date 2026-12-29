import type { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';
import { createClient } from 'redis';
import { logger } from './logger';

/**
 * Rate-limit counters in Redis, shared by every API instance (with several instances behind a load
 * balancer, in-memory counters would let each instance allow the full limit). One fixed window per
 * key: INCR, the expiry set on the first hit, and the remaining time, in one atomic script.
 */

const SCRIPT = `
local hits = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if hits == 1 or ttl < 0 then
    redis.call('PEXPIRE', KEYS[1], ARGV[1])
    ttl = tonumber(ARGV[1])
end
return { hits, ttl }`;

/** The commands the store needs (node-redis v5 shape), so tests and other clients can provide them. */
export interface RedisLike {
    eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
    decr(key: string): Promise<unknown>;
    del(key: string): Promise<unknown>;
}

/** A slow or unreachable Redis must not hold requests: past this, the limiter lets them through. */
const COMMAND_TIMEOUT_MS = 500;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`redis did not answer within ${ms} ms`)), ms);
    });
    return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

export class RedisStore implements Store {
    readonly localKeys = false;
    private windowMs = 60_000;

    constructor(
        private readonly client: RedisLike,
        /** One prefix per limiter: the same client IP has separate counters for each. */
        readonly prefix: string,
        private readonly timeoutMs = COMMAND_TIMEOUT_MS,
    ) {}

    init(options: Options): void {
        this.windowMs = options.windowMs;
    }

    private key(key: string) {
        return `${this.prefix}${key}`;
    }

    async increment(key: string): Promise<ClientRateLimitInfo> {
        const reply = (await withTimeout(
            this.client.eval(SCRIPT, { keys: [this.key(key)], arguments: [String(this.windowMs)] }),
            this.timeoutMs,
        )) as [number, number];
        const [totalHits, ttl] = reply;
        return { totalHits: Number(totalHits), resetTime: new Date(Date.now() + Number(ttl)) };
    }

    async decrement(key: string): Promise<void> {
        await withTimeout(this.client.decr(this.key(key)), this.timeoutMs);
    }

    async resetKey(key: string): Promise<void> {
        await withTimeout(this.client.del(this.key(key)), this.timeoutMs);
    }
}

let client: ReturnType<typeof createClient> | undefined;
let connecting: Promise<unknown> | undefined;

/**
 * The shared connection, opened once. While it is down commands fail at once (no offline queue,
 * which would hold every request until Redis returns) and the limiters let requests through
 * (passOnStoreError) rather than take the API down with it; it reconnects in the background.
 */
export function redisClient(url: string): RedisLike {
    if (!client) {
        client = createClient({
            url,
            disableOfflineQueue: true,
            socket: { connectTimeout: 5_000, reconnectStrategy: (retries) => Math.min(retries * 200, 5_000) },
        });
        client.on('error', (err: Error) => logger.warn({ error: err.message }, 'redis error'));
        connecting = client.connect().catch((err: unknown) => {
            logger.error({ error: (err as Error).message }, 'redis connection failed');
        });
    }
    const c = client;
    return {
        eval: (script, options) => c.eval(script, options),
        decr: (key) => c.decr(key),
        del: (key) => c.del(key),
    };
}

/** Resolves once the first connection attempt settled (tests; the app does not wait). */
export async function redisConnected(): Promise<void> {
    await connecting;
}

/** Closes the connection on shutdown (no-op without Redis). */
export async function closeRedis(): Promise<void> {
    if (!client) return;
    const c = client;
    client = undefined;
    connecting = undefined;
    try {
        await c.close();
    } catch {
        c.destroy();
    }
}
