/**
 * Regression: the pg driver adapter mis-handles timestamps when the session TimeZone isn't UTC.
 * The test database defaults to Asia/Tokyo (see helpers/db.ts); the app pins its sessions to UTC.
 */
import { prisma } from '../src/core/prisma';
import { truncateAll } from './helpers/db';

beforeEach(() => truncateAll());
afterAll(() => prisma.$disconnect());

it('the test database really defaults to a non-UTC zone (so this test means something)', async () => {
    const { Client } = await import('pg');
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    const { rows } = await c.query<{ tz: string }>("SELECT current_setting('TimeZone') AS tz");
    await c.end();
    expect(rows[0]?.tz).toBe('Asia/Tokyo');
});

it('application sessions run in UTC', async () => {
    const [row] = await prisma.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`;
    expect(row?.tz).toBe('UTC');
});

it('SQL now(), DB defaults and Prisma-written instants agree with the JS clock', async () => {
    const before = Date.now();
    const [row] = await prisma.$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
    const job = await prisma.job.create({ data: { name: 't', payload: {} } }); // runAt: DB default
    const written = await prisma.job.create({ data: { name: 't', payload: {}, runAt: new Date(before) } });
    const [raw] = await prisma.$queryRaw<
        { epoch: number }[]
    >`SELECT extract(epoch FROM "runAt")::float8 * 1000 AS epoch FROM "Job" WHERE id = ${written.id}`;
    const after = Date.now();

    for (const t of [row.now.getTime(), job.runAt.getTime()]) {
        expect(t).toBeGreaterThanOrEqual(before - 2000);
        expect(t).toBeLessThanOrEqual(after + 2000);
    }
    expect(Math.round(raw.epoch)).toBe(before); // the absolute instant stored in PostgreSQL
});
