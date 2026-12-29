/**
 * Load test (P6-3). Runs the API in-process against a database filled by `npm run db:seed:volume`.
 *
 *   DATABASE_URL=postgresql://…/booking_perf JWT_ACCESS_SECRET=… npm run perf
 *
 * Scenarios: catalog, 7-day slot search, provider schedule, and a contention scenario where
 * 200 customers race for 10 free slots of one provider (expect exactly 10 × 201, the rest 409, no 5xx).
 */
import autocannon, { type Result } from 'autocannon';
import type { AddressInfo } from 'node:net';

process.env.NODE_ENV ??= 'test'; // no access logs during the run
process.env.RATE_LIMIT_MAX = '100000000';
process.env.AUTH_RATE_LIMIT_MAX = '100000000';
process.env.EMAIL_TRANSPORT = 'memory';

const DURATION = Number(process.env.PERF_DURATION ?? 10);
const CONNECTIONS = Number(process.env.PERF_CONNECTIONS ?? 50);

function row(name: string, r: Result, extra = '') {
    const l = r.latency;
    return `| ${name} | ${Math.round(r.requests.average)} | ${l.p50} | ${l.p90} | ${l.p99} | ${r.non2xx} | ${r.errors} | ${extra} |`;
}

async function main() {
    const { default: app } = await import('../src/app');
    const { prisma } = await import('../src/core/prisma');
    const { signAccessToken } = await import('../src/core/auth');

    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const provider = await prisma.user.findFirstOrThrow({ where: { email: 'provider1@volume.local' } });
    const service = await prisma.service.findFirstOrThrow({
        where: { providerId: provider.id },
        orderBy: { name: 'asc' },
    });
    const results: string[] = [];

    const run = (opts: autocannon.Options) =>
        new Promise<Result>((resolve, reject) =>
            autocannon(
                { connections: CONNECTIONS, ...(opts.amount ? {} : { duration: DURATION }), ...opts },
                (err, res) => (err ? reject(err instanceof Error ? err : new Error(String(err))) : resolve(res)),
            ),
        );

    results.push(row('GET /services?sort=price', await run({ url: `${base}/api/v1/services?limit=20&sort=price` })));
    results.push(
        row('GET /services/:id/slots?days=7', await run({ url: `${base}/api/v1/services/${service.id}/slots?days=7` })),
    );
    results.push(
        row(
            'GET /bookings?as=provider',
            await run({
                url: `${base}/api/v1/bookings?as=provider&limit=20`,
                headers: { authorization: `Bearer ${signAccessToken(provider)}` },
            }),
        ),
    );

    // contention: 10 free half-hour slots (:30–:00 gaps between the provider's hourly bookings)
    const firstFuture = await prisma.booking.findFirstOrThrow({
        where: { providerId: provider.id, startAt: { gt: new Date(Date.now() + 3 * 3_600_000) } },
        orderBy: { startAt: 'asc' },
    });
    const slots = Array.from({ length: 10 }, (_, i) =>
        new Date(firstFuture.startAt.getTime() + (i * 60 + 30) * 60_000).toISOString(),
    );
    const customers = await prisma.user.findMany({
        where: { email: { startsWith: 'customer' } },
        take: 200,
        orderBy: { email: 'desc' },
    });
    const tokens = customers.map((c) => signAccessToken(c));
    let n = 0;
    const statuses: Record<number, number> = {};
    const contention = await run({
        url: `${base}/api/v1/bookings`,
        amount: tokens.length * slots.length,
        requests: [
            {
                method: 'POST',
                setupRequest: (req) => {
                    const i = n++;
                    return {
                        ...req,
                        headers: {
                            'content-type': 'application/json',
                            authorization: `Bearer ${tokens[i % tokens.length]}`,
                        },
                        body: JSON.stringify({
                            serviceId: service.id,
                            startAt: slots[Math.floor(i / tokens.length) % slots.length],
                        }),
                    };
                },
                onResponse: (status) => {
                    statuses[status] = (statuses[status] ?? 0) + 1;
                },
            },
        ],
    });
    const won = await prisma.booking.count({
        where: { providerId: provider.id, startAt: { in: slots.map((s) => new Date(s)) } },
    });
    results.push(
        row('POST /bookings (contention)', contention, `statuses ${JSON.stringify(statuses)}; rows created ${won}/10`),
    );

    console.log(`\n${CONNECTIONS} connections, ${DURATION}s per read scenario\n`);
    console.log('| Scenario | req/s | p50 ms | p90 ms | p99 ms | non-2xx | errors | notes |');
    console.log('|---|---|---|---|---|---|---|---|');
    console.log(results.join('\n'));

    // leave the dataset as it was
    await prisma.booking.deleteMany({
        where: { providerId: provider.id, startAt: { in: slots.map((s) => new Date(s)) } },
    });
    server.close();
    await prisma.$disconnect();
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
