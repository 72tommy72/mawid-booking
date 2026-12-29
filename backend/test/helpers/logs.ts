import { logger } from '../../src/core/logger';

export type LogLine = Record<string, unknown> & { level: string; msg: string };

/**
 * Captures what the process logger writes (tests route it through process.stdout)
 * at the given level, and returns the parsed JSON lines.
 */
export function captureLogs(level = 'info') {
    const previousLevel = logger.level;
    logger.level = level;
    const chunks: string[] = [];
    const spy = jest.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
        chunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
        return true;
    });
    return {
        raw: () => chunks.join(''),
        lines: (): LogLine[] =>
            chunks
                .join('')
                .split('\n')
                .filter((l) => l.trim().startsWith('{'))
                .map((l) => JSON.parse(l) as LogLine),
        restore: () => {
            spy.mockRestore();
            logger.level = previousLevel;
        },
    };
}

/** The access log line is written on the response 'finish' event; give it a tick. */
export const flushLogs = () => new Promise((resolve) => setImmediate(resolve));
