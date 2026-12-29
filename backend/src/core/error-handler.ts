import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError, fromDatabaseError, NotFoundError } from './errors';
import { reportError } from './error-reporting';
import { redactUrl } from './http-logger';
import { logger } from './logger';
import { requestIdOf } from './request-id';

export const notFoundHandler: RequestHandler = (req) => {
    throw new NotFoundError(`Route ${req.method} ${req.path}`, 'ROUTE_NOT_FOUND');
};

/** body-parser errors carry a `type` string. */
function bodyParserType(err: unknown): string | undefined {
    return typeof err === 'object' && err !== null && 'type' in err && typeof err.type === 'string'
        ? err.type
        : undefined;
}

/**
 * The only place errors become HTTP responses.
 * Body: { error: { code, message, details?, requestId } }. Internal details are never sent;
 * unexpected errors are logged with their stack and reported (Sentry) under the same request id.
 */
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
    let appError: AppError | null = err instanceof AppError ? err : fromDatabaseError(err);

    if (!appError && bodyParserType(err) === 'entity.parse.failed') {
        appError = new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
    }
    if (!appError && bodyParserType(err) === 'entity.too.large') {
        appError = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    }

    const context = () => ({
        requestId: requestIdOf(req),
        userId: req.user?.id,
        method: req.method,
        path: redactUrl(req.path),
    });

    if (!appError) {
        reportError(err instanceof Error ? err : new Error(String(err)), context());
        res.status(500).json({
            error: { code: 'INTERNAL_ERROR', message: 'Internal server error', requestId: req.id },
        });
        return;
    }
    if (appError.status === 503) {
        // an expected, transient condition (pool exhausted, lock timeout): the client retries
        res.setHeader('Retry-After', '1');
        logger.warn({ code: appError.code, requestId: req.id }, appError.message);
    } else if (appError.status >= 500) {
        reportError(appError, context(), appError.message);
    }

    res.status(appError.status).json({
        error: {
            code: appError.code,
            message: appError.message,
            ...(appError.details !== undefined ? { details: appError.details } : {}),
            requestId: req.id,
        },
    });
};
