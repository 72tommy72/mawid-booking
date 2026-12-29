import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

const MIGRATIONS_DIR = join(__dirname, '../../prisma/migrations');

export function testDatabaseUrl(): string {
    return process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/booking_test';
}

/**
 * Recreates the public schema and applies every committed migration in order,
 * so the tests run against exactly the SQL that ships.
 */
export async function resetDatabase(url = testDatabaseUrl()): Promise<void> {
    const client = new Client({ connectionString: url });
    await client.connect();
    try {
        await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
        // A deliberately non-UTC server default: the app must not depend on the server TimeZone
        // (see PG_SESSION_OPTIONS in src/core/prisma.ts and test/timezone.test.ts).
        await client.query(
            "DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'Asia/Tokyo'); END $$;",
        );
        const dirs = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => d.name)
            .sort();
        for (const dir of dirs) {
            const sql = readFileSync(join(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf8');
            try {
                await client.query(sql);
            } catch (e) {
                throw new Error(`Migration ${dir} failed: ${(e as Error).message}`);
            }
        }
    } finally {
        await client.end();
    }
}

/** Empties every application table (keeps the schema). */
export async function truncateAll(url = testDatabaseUrl()): Promise<void> {
    const client = new Client({ connectionString: url });
    await client.connect();
    try {
        const { rows } = await client.query<{ tablename: string }>(
            "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT LIKE '_prisma%'",
        );
        if (rows.length) {
            await client.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
        }
    } finally {
        await client.end();
    }
}
