import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { config } from '../config/env';
import { logger } from './logger';

/**
 * Every session runs in UTC. The pg driver adapter writes JS Dates as UTC wall-clock without an
 * offset and reads timestamptz ignoring the session offset; on a server whose TimeZone isn't UTC
 * that silently shifts every stored instant and disagrees with SQL now()/DEFAULT CURRENT_TIMESTAMP.
 * Pinning the session makes it independent of the server's configuration.
 */
export const PG_SESSION_OPTIONS = '-c TimeZone=UTC';

export const prisma = new PrismaClient({
    adapter: new PrismaPg({
        connectionString: config.databaseUrl,
        max: config.databasePoolMax,
        options: PG_SESSION_OPTIONS,
    }),
});

/** Fails fast: the server must not start without a database (F-20). */
export const connectDB = async () => {
    await prisma.$connect();
    await prisma.$queryRaw`SELECT 1`;
    logger.info('Connected to the database');
};
