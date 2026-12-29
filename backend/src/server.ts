import { config } from './config/env'; // first: loads .env and validates it
import { flushErrorReports, initErrorReporting, installCrashHandlers, reportError } from './core/error-reporting';
import { logger } from './core/logger';
import { connectDB, prisma } from './core/prisma';
import { closeRedis } from './core/rate-limit-store';
import { createGracefulShutdown } from './core/shutdown';
import { markShuttingDown } from './modules/health/health.routes';
import app from './app';

async function main() {
    initErrorReporting('api');
    installCrashHandlers();
    await connectDB(); // fail fast: never serve without a database

    const server = app.listen(config.port, () => {
        logger.info({ port: config.port, env: config.env }, 'server listening');
    });
    // idle keep-alive sockets must outlive the reverse proxy's, or it reuses a socket we just closed
    server.keepAliveTimeout = config.http.keepAliveTimeoutMs;
    server.headersTimeout = config.http.keepAliveTimeoutMs + 1000;

    const shutdown = createGracefulShutdown({
        server,
        drainDelayMs: config.shutdown.drainDelayMs,
        timeoutMs: config.shutdown.timeoutMs,
        beforeClose: markShuttingDown,
        afterClose: async () => {
            await prisma.$disconnect();
            await closeRedis();
            await flushErrorReports();
        },
    });
    const onSignal = (signal: string) => void shutdown(signal).then((code) => process.exit(code));
    process.once('SIGTERM', () => onSignal('SIGTERM'));
    process.once('SIGINT', () => onSignal('SIGINT'));
}

main().catch(async (error: unknown) => {
    reportError(error, {}, 'failed to start server');
    await flushErrorReports();
    process.exit(1);
});
