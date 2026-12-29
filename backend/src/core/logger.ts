import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import { config } from '../config/env';

/**
 * Anything that might carry a credential is masked wherever it appears in a log object,
 * as a second line of defence behind the request/response serializers (which never
 * include headers in the first place).
 */
export const REDACT_PATHS = [
    'req.headers.authorization',
    'req.headers.cookie',
    'res.headers["set-cookie"]',
    'headers.authorization',
    'headers.cookie',
    'password',
    'passwordHash',
    'currentPassword',
    'newPassword',
    'token',
    'refreshToken',
    'accessToken',
    '*.password',
    '*.passwordHash',
    '*.currentPassword',
    '*.newPassword',
    '*.token',
    '*.refreshToken',
    '*.accessToken',
];

export function loggerOptions(level: string): LoggerOptions {
    return {
        level,
        base: { service: 'booking-api' },
        timestamp: pino.stdTimeFunctions.isoTime,
        redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
        serializers: { err: pino.stdSerializers.err },
        formatters: { level: (label) => ({ level: label }) },
    };
}

export function createLogger(level: string, destination?: DestinationStream): Logger {
    return destination ? pino(loggerOptions(level), destination) : pino(loggerOptions(level));
}

function canResolve(moduleName: string): boolean {
    try {
        require.resolve(moduleName);
        return true;
    } catch {
        return false;
    }
}

function defaultDestination(): DestinationStream | undefined {
    // tests write through process.stdout so a test can capture and inspect log lines
    if (config.isTest) return process.stdout;
    // human-readable output for local development in a terminal; JSON everywhere else
    // (pino-pretty is a dev dependency, absent from the production image)
    if (config.env === 'development' && process.stdout.isTTY && canResolve('pino-pretty')) {
        return pino.transport({ target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss.l' } });
    }
    return undefined;
}

/** The process-wide logger: one JSON object per line on stdout. */
export const logger: Logger = createLogger(config.logLevel, defaultDestination());
