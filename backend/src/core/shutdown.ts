import type { Server } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { logger } from './logger';

export interface GracefulShutdownOptions {
    server: Server;
    /**
     * Time between failing readiness and closing the listener, so a load balancer that polls
     * /ready stops routing new requests here first. 0 when nothing polls (local, compose).
     */
    drainDelayMs: number;
    /** In-flight requests get this long to finish before their connections are cut. */
    timeoutMs: number;
    /** Runs first: mark the instance as not ready. */
    beforeClose?: () => void;
    /** Runs after the HTTP server is closed: release the database pool, flush reports. */
    afterClose?: () => Promise<void>;
}

/**
 * SIGTERM sequence: fail readiness → (drain delay) → stop accepting connections and close idle
 * keep-alive sockets → let in-flight requests finish → release resources. Requests still running
 * after `timeoutMs` have their connections closed. Resolves with the process exit code
 * (0 = clean, 1 = had to cut connections or a cleanup step failed). Idempotent.
 */
export function createGracefulShutdown(opts: GracefulShutdownOptions): (signal: string) => Promise<number> {
    let running: Promise<number> | undefined;

    // close() stops accepting and closes the sockets that are idle right now; a keep-alive socket
    // whose request finishes later would stay open until its idle timeout, so sweep again
    // until every connection is gone
    const closeServer = () =>
        new Promise<void>((resolve, reject) => {
            const sweep = setInterval(() => opts.server.closeIdleConnections(), 50);
            opts.server.close((err) => {
                clearInterval(sweep);
                if (err) reject(err);
                else resolve();
            });
            opts.server.closeIdleConnections();
        });

    return (signal: string) => {
        running ??= (async () => {
            logger.info({ signal }, 'shutting down');
            opts.beforeClose?.();
            if (opts.drainDelayMs > 0) await sleep(opts.drainDelayMs);

            let timedOut = false;
            const deadline = setTimeout(() => {
                timedOut = true;
                logger.warn({ timeoutMs: opts.timeoutMs }, 'shutdown timeout: closing remaining connections');
                opts.server.closeAllConnections();
            }, opts.timeoutMs);
            let code = 0;
            try {
                await closeServer();
            } catch (err) {
                // ERR_SERVER_NOT_RUNNING: already closed, nothing to wait for
                if ((err as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
                    logger.error({ err }, 'error while closing the HTTP server');
                    code = 1;
                }
            } finally {
                clearTimeout(deadline);
            }
            if (timedOut) code = 1;

            try {
                await opts.afterClose?.();
            } catch (err) {
                logger.error({ err }, 'error while releasing resources');
                code = 1;
            }
            logger.info({ code }, 'shutdown complete');
            return code;
        })();
        return running;
    };
}
