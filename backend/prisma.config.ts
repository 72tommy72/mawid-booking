import 'dotenv/config';
import { defineConfig } from 'prisma/config';

/**
 * DATABASE_URL is optional here on purpose: `prisma generate` (run on install and in the Docker
 * build) needs no database, while migrate/seed commands fail with a clear message without it.
 */
const url = process.env.DATABASE_URL;

export default defineConfig({
    schema: 'prisma/schema.prisma',
    migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
    ...(url ? { datasource: { url } } : {}),
});
