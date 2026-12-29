import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler } from 'express';

const SAFE_ID = /^[A-Za-z0-9._-]{1,100}$/;

/** Accepts a well-formed incoming X-Request-Id or generates one, and echoes it back. */
export const requestId: RequestHandler = (req, res, next) => {
    const incoming = req.get('x-request-id');
    req.id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-Id', req.id);
    next();
};

/**
 * The request's correlation id as a string. pino-http widens `IncomingMessage.id` to
 * `string | number | object`; here it is always the string set by `requestId` above.
 */
export const requestIdOf = (req: Request): string => req.id as string;
