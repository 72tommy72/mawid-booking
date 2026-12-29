import * as Sentry from '@sentry/node';
import { config } from '../config/env';
import { logger } from './logger';

export interface ErrorContext {
    requestId?: string;
    userId?: string;
    method?: string;
    path?: string;
    jobId?: string;
    jobName?: string;
    task?: string;
    [key: string]: unknown;
}

let enabled = false;

/**
 * Turns on Sentry when a DSN is configured.
 *
 * Deliberately minimal: errors only, with an explicit list of integrations. No tracing, no HTTP
 * instrumentation (so no request headers, bodies, cookies or IP addresses leave the process),
 * no local variables. What an event carries is exactly what `reportError` puts in its scope:
 * the stack (with source lines), the request id, the user id and the method/path.
 * Process-level crashes go through `installCrashHandlers` rather than Sentry's own handlers,
 * so there is one path: log → report → flush → exit.
 */
export function initErrorReporting(
    component: 'api' | 'worker',
    options: Pick<Sentry.NodeOptions, 'dsn' | 'transport'> = {},
): boolean {
    const dsn = options.dsn ?? config.sentry.dsn;
    if (!dsn) return false;
    Sentry.initWithoutDefaultIntegrations({
        dsn,
        ...(options.transport ? { transport: options.transport } : {}),
        environment: config.env,
        release: config.sentry.release,
        // belt and braces: even if an integration were added later, collect nothing from requests
        dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
        integrations: [
            Sentry.eventFiltersIntegration(),
            Sentry.functionToStringIntegration(),
            Sentry.linkedErrorsIntegration(),
            Sentry.contextLinesIntegration(),
            Sentry.nodeContextIntegration(),
        ],
        initialScope: { tags: { component } },
    });
    enabled = true;
    return true;
}

/** Logs an unexpected error with its stack and context, and forwards it to Sentry when enabled. */
export function reportError(err: unknown, context: ErrorContext = {}, message = 'unhandled error'): void {
    logger.error({ err, ...context }, message);
    if (!enabled) return;
    Sentry.withScope((scope) => {
        const { userId, requestId, ...extra } = context;
        if (userId) scope.setUser({ id: userId });
        if (requestId) scope.setTag('requestId', requestId);
        scope.setContext('context', extra);
        Sentry.captureException(err);
    });
}

/** Waits for queued reports to be sent (before the process exits). */
export async function flushErrorReports(timeoutMs = 2000): Promise<void> {
    if (enabled) await Sentry.flush(timeoutMs);
}

/** Stops reporting and releases the client (tests, shutdown). */
export async function closeErrorReporting(): Promise<void> {
    if (!enabled) return;
    enabled = false;
    await Sentry.close(2000);
}

/**
 * An uncaught exception or unhandled rejection leaves the process in an unknown state:
 * log it, report it, flush, and exit non-zero so the supervisor restarts a clean process.
 */
export function installCrashHandlers(): void {
    const crash = (kind: string) => (err: unknown) => {
        reportError(err, { kind }, 'process crashed');
        void flushErrorReports().finally(() => process.exit(1));
    };
    process.on('uncaughtException', crash('uncaughtException'));
    process.on('unhandledRejection', crash('unhandledRejection'));
}
