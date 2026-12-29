import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Request } from 'express';
import type { Logger } from 'pino';
import { pinoHttp, type HttpLogger } from 'pino-http';

/** Probe and scrape endpoints are hit every few seconds; logging them would drown the rest. */
const QUIET_PATHS = new Set(['/health', '/ready', '/metrics']);

/**
 * Secrets that travel in the path stay out of the logs: the calendar feed URL is its own
 * credential (anyone holding it reads the provider's bookings).
 */
export function redactUrl(url: string | undefined): string {
    return (url ?? '').replace(/(\/calendar\/)[^/?#]+/, '$1[redacted]');
}

type SerializedReq = { id?: unknown; method?: string; url?: string; remoteAddress?: string; raw?: IncomingMessage };

/**
 * One access-log line per request, carrying the same request id the client sees in
 * X-Request-Id, the authenticated user (if any) and the response time.
 * Headers are never logged: no Authorization, no cookies, no Set-Cookie.
 */
export function createHttpLogger(logger: Logger): HttpLogger {
    return pinoHttp({
        logger,
        genReqId: (req: IncomingMessage) => (req as Request).id,
        customProps: (req: IncomingMessage) => {
            const user = (req as Request).user;
            return user ? { userId: user.id } : {};
        },
        customLogLevel: (req: IncomingMessage, res: ServerResponse, err?: Error) => {
            if (err || res.statusCode >= 500) return 'error';
            if (res.statusCode >= 400) return 'warn';
            // image hits come with every page view of the clients; only failures are worth a line
            // originalUrl: inside the mounted /media router, req.url has the prefix stripped
            if (((req as Request).originalUrl ?? req.url ?? '').startsWith('/media/')) return 'silent';
            return 'info';
        },
        customSuccessMessage: (req: IncomingMessage, res: ServerResponse) =>
            `${req.method} ${redactUrl((req as Request).originalUrl)} ${res.statusCode}`,
        customErrorMessage: (req: IncomingMessage, res: ServerResponse) =>
            `${req.method} ${redactUrl((req as Request).originalUrl)} ${res.statusCode}`,
        autoLogging: { ignore: (req: IncomingMessage) => QUIET_PATHS.has((req.url ?? '').split('?')[0] ?? '') },
        serializers: {
            req: (req: SerializedReq) => ({
                id: req.id,
                method: req.method,
                url: redactUrl((req.raw as Request | undefined)?.originalUrl ?? req.url),
                // req.ip honours `trust proxy`, so behind Caddy/Nginx this is the client, not the proxy
                ip: (req.raw as Request | undefined)?.ip ?? req.remoteAddress,
            }),
            res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
        },
    });
}
