import rateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit';
import type { Request } from 'express';
import { config } from '../config/env';
import { RedisStore, redisClient } from './rate-limit-store';

const handler: Options['handler'] = (req, res, _next, options) => {
    res.status(options.statusCode).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later', requestId: req.id },
    });
};

/**
 * Counters live in memory (one instance) or, with REDIS_URL, in Redis (shared by every instance).
 * If Redis is unreachable the limiter lets requests through instead of failing them.
 */
const store = (name: string) =>
    config.rateLimit.redisUrl
        ? { store: new RedisStore(redisClient(config.rateLimit.redisUrl), `rl:${name}:`), passOnStoreError: true }
        : {};

const base = {
    windowMs: config.rateLimit.windowMs,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler,
} as const;

/** Applied to the whole API. */
export const globalLimiter = rateLimit({ ...base, ...store('global'), limit: config.rateLimit.max });

/** Credential and token endpoints, per client IP. */
export const authLimiter = rateLimit({ ...base, ...store('auth'), limit: config.rateLimit.authMax });

/**
 * Per target account, so a distributed attack (many IPs) against one email is still throttled.
 * Keyed by the normalized email in the body; falls back to the IP.
 */
export const perEmailLimiter = rateLimit({
    ...base,
    ...store('email'),
    limit: config.rateLimit.authMax,
    keyGenerator: (req: Request) => {
        const body = req.body as { email?: unknown } | undefined;
        const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
        return email ? `email:${email}` : `ip:${ipKeyGenerator(req.ip ?? '')}`;
    },
});
