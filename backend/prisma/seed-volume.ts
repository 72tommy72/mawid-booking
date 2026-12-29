/**
 * Volume seed for performance work (P5-4). Set-based SQL, runs in seconds.
 *
 *   DATABASE_URL=… PROVIDERS=200 CUSTOMERS=5000 BOOKINGS_PER_PROVIDER=500 npm run db:seed:volume
 *
 * Respects every constraint: bookings of a provider are hourly (no overlap), and at any given hour
 * distinct providers get distinct customers (no customer overlap). Past bookings are mostly COMPLETED,
 * future ones PENDING/CONFIRMED. Intended for an empty, dedicated database.
 */
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL as string, options: '-c TimeZone=UTC' }),
});
const P = Number(process.env.PROVIDERS ?? 200);
const C = Math.max(Number(process.env.CUSTOMERS ?? 5000), P);
const B = Number(process.env.BOOKINGS_PER_PROVIDER ?? 500);

async function step(label: string, sql: string) {
    const t = Date.now();
    const n = await prisma.$executeRawUnsafe(sql);
    console.log(`${label.padEnd(16)} ${String(n).padStart(8)} rows  ${Date.now() - t} ms`);
}

async function main() {
    const hash = await bcrypt.hash('Password123', 10);
    await step(
        'providers',
        `
        INSERT INTO "User"(id, name, email, "passwordHash", role, timezone, "emailVerifiedAt", "updatedAt")
        SELECT gen_random_uuid()::text, 'Provider ' || g, 'provider' || g || '@volume.local', '${hash}', 'PROVIDER', 'Africa/Cairo', now(), now()
        FROM generate_series(1, ${P}) g`,
    );
    await step(
        'profiles',
        `
        INSERT INTO "ProviderProfile"("userId", "businessName", city, latitude, longitude, "updatedAt")
        SELECT id, name || ' Studio', 'Cairo', 29.95 + random() * 0.2, 31.15 + random() * 0.3, now()
        FROM "User" WHERE email LIKE 'provider%@volume.local'`,
    );
    await step(
        'customers',
        `
        INSERT INTO "User"(id, name, email, "passwordHash", role, "emailVerifiedAt", "updatedAt")
        SELECT gen_random_uuid()::text, 'Customer ' || g, 'customer' || g || '@volume.local', '${hash}', 'CUSTOMER', now(), now()
        FROM generate_series(1, ${C}) g`,
    );
    await step(
        'working hours',
        `
        INSERT INTO "WorkingHours"(id, "providerId", weekday, "startMinute", "endMinute")
        SELECT gen_random_uuid()::text, u.id, d::"Weekday", 0, 1440
        FROM "User" u CROSS JOIN unnest(ARRAY['SUNDAY','MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY']) d
        WHERE u.email LIKE 'provider%@volume.local'`,
    );
    await step(
        'services',
        `
        INSERT INTO "Service"(id, "providerId", name, "durationMin", price, "updatedAt")
        SELECT gen_random_uuid()::text, u.id, 'Service ' || s || ' of ' || u.name, 30, 100 + s * 50, now()
        FROM "User" u CROSS JOIN generate_series(1, 3) s
        WHERE u.email LIKE 'provider%@volume.local'`,
    );
    await step(
        'bookings',
        `
        WITH p AS (SELECT id, row_number() OVER (ORDER BY id) - 1 AS i FROM "User" WHERE email LIKE 'provider%@volume.local'),
             c AS (SELECT id, row_number() OVER (ORDER BY id) - 1 AS j FROM "User" WHERE email LIKE 'customer%@volume.local'),
             s AS (SELECT DISTINCT ON ("providerId") id, "providerId", price FROM "Service" ORDER BY "providerId", name),
             slots AS (
                SELECT p.id AS provider_id, p.i, k,
                       date_trunc('hour', now()) + ((k - ${Math.floor(B / 2)}) * interval '1 hour') AS start_at
                FROM p CROSS JOIN generate_series(0, ${B - 1}) k)
        INSERT INTO "Booking"(id, "customerId", "providerId", "serviceId", "startAt", "endAt", "blockedUntil",
                              status, "priceAmount", currency, "createdAt", "updatedAt")
        SELECT gen_random_uuid()::text, c.id, sl.provider_id, s.id, sl.start_at, sl.start_at + interval '30 minutes',
               sl.start_at + interval '30 minutes',
               (CASE WHEN sl.start_at > now() THEN (CASE WHEN sl.k % 3 = 0 THEN 'PENDING' ELSE 'CONFIRMED' END)
                     WHEN sl.k % 10 = 0 THEN 'CANCELLED' WHEN sl.k % 10 = 1 THEN 'NO_SHOW' ELSE 'COMPLETED' END)::"BookingStatus",
               s.price, 'EGP', sl.start_at - interval '3 days', now()
        FROM slots sl
        JOIN s ON s."providerId" = sl.provider_id
        JOIN c ON c.j = (sl.i + sl.k * ${P}) % ${C}`,
    );
    await step(
        'booking events',
        `
        INSERT INTO "BookingEvent"(id, "bookingId", type, "toStatus", "actorId", "createdAt")
        SELECT gen_random_uuid()::text, id, 'CREATED', 'PENDING', "customerId", "createdAt" FROM "Booking"`,
    );
    await step(
        'reviews',
        `
        INSERT INTO "Review"(id, "userId", "serviceId", rating, comment, "createdAt")
        SELECT gen_random_uuid()::text, "customerId", "serviceId", 1 + (abs(hashtext(id)) % 5), 'Volume review', "endAt"
        FROM (SELECT DISTINCT ON ("customerId", "serviceId") id, "customerId", "serviceId", "endAt"
              FROM "Booking" WHERE status = 'COMPLETED' ORDER BY "customerId", "serviceId", "startAt") x`,
    );
    await prisma.$executeRawUnsafe('ANALYZE');
}

main()
    .catch((e) => {
        console.error(e);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
