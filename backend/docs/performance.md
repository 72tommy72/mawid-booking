# Performance

Measurements are taken on the volume dataset (`npm run db:seed:volume`): 200 providers, 5,000 customers,
600 services, **100,000 bookings**, 100,000 history events, 5,000 reviews — PostgreSQL 16, local, after `ANALYZE`.

## P5-1 — Query plans (EXPLAIN ANALYZE)

Every index exists because a query below needs it. Times are execution times of a single run.

| #   | Query (where it runs)                                            | Plan                                                                        | Time               |
| --- | ---------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------ |
| Q1  | Provider schedule, next 7 days (`GET /bookings?as=provider`)     | Index Scan `Booking(providerId, startAt)`                                   | 0.13 ms            |
| Q2  | Customer history, keyset page (`GET /bookings`)                  | Bitmap Index Scan `Booking(customerId, startAt)`                            | 0.11 ms            |
| Q3  | Busy intervals for one day (slot generation, booking checks)     | Index Scan `Booking(providerId, startAt)`                                   | 0.09 ms            |
| Q4  | Reviews of a service, newest first (`GET /services/:id/reviews`) | before: **Seq Scan** on Review → after: `Review(serviceId, createdAt DESC)` | 0.66 → **0.13** ms |
| Q5  | Review eligibility (completed booking of the service)            | BitmapAnd of `(customerId, startAt)` and `(serviceId)`                      | 0.06 ms            |
| Q6  | "Already reviewed?"                                              | before: **Seq Scan** → after: `Review(userId)`                              | 0.50 → **0.03** ms |
| Q7  | Booking history (`GET /bookings/:id/events`)                     | Index Scan `BookingEvent(bookingId, createdAt)`                             | 0.06 ms            |

Q4 and Q6 were linear in the number of reviews; they are now logarithmic. The other queries were already
served by the indexes created with the scheduling model (P2-1).

Also served by indexes, not listed: token lookups (`RefreshToken.tokenHash`, `OneTimeToken.tokenHash` — unique),
refresh-family revocation (`RefreshToken.familyId`), working hours by provider/weekday, time off by
provider/start. The GiST indexes behind the exclusion constraints also support range lookups per provider.

Deliberately **not** added:

- `Booking(status)` alone — low cardinality; status is always combined with provider/customer/time.
- ~~A trigram index for service name search~~ — added in P10-4, see below.

Reproduce: create a dedicated database, apply migrations, run the volume seed, then run
`EXPLAIN (ANALYZE, BUFFERS)` on the queries above (see `perf/queries.sql`).

## P10-4 — Text search

Catalog search (`GET /services?q=`) matches the service name, its description **and the provider name**;
admin user search (`GET /admin/users?q=`) matches name or email over **all users**, the table that grows
fastest. Substring `ILIKE '%term%'` cannot use a btree index, so `pg_trgm` GIN indexes were added on
`Service.name`, `Service.description`, `User.name` and `User.email` (migration `20260925120000_search_indexes`).

On the volume dataset:

| Query                              | Plan                                                                           | Time    |
| ---------------------------------- | ------------------------------------------------------------------------------ | ------- |
| Catalog search incl. provider name | provider-name sub-select: Bitmap Index Scan `User_name_trgm_idx` (5,200 users) | 0.46 ms |
| Same, 600 services                 | Seq Scan on `Service` — the planner correctly prefers it at this size          |         |
| Same with `enable_seqscan = off`   | BitmapOr of `Service_name_trgm_idx` and `Service_description_trgm_idx`         |         |

Trigram indexes help for terms of 3+ characters; shorter terms fall back to a scan, which is acceptable
for a catalog. They cost some write overhead on `User` and `Service` inserts/updates, both low-rate tables.

## P6-3 — Load test

`npm run perf` (autocannon, API in-process, the volume dataset above). Single Node process, local
PostgreSQL; numbers are for comparison between versions, not capacity planning.

### Reads

| Scenario                             | Connections | req/s             | p50 ms  | p90 ms  | p99 ms  | non-2xx |
| ------------------------------------ | ----------- | ----------------- | ------- | ------- | ------- | ------- |
| `GET /services?limit=20&sort=price`  | 10          | 312               | 30      | 42      | 59      | 0       |
| `GET /services/:id/slots?days=7`     | 10          | 181               | 52      | 67      | 104     | 0       |
| `GET /bookings?as=provider&limit=20` | 10          | 256               | 37      | 45      | 67      | 0       |
| same three                           | 50          | ≈ 300 / 170 / 250 | 150–285 | 190–320 | 320–700 | 0       |

Throughput does not grow from 10 to 50 connections: one Node process is CPU-bound at ~3 ms of
work per request (Prisma's query compiler, JSON serialization), and higher concurrency only adds
queueing. The API is stateless and all invariants live in PostgreSQL, so it scales by running more
instances behind the proxy.

### Contention — 200 customers racing for 10 slots (2,000 booking requests)

| Version                                               | req/s   | p50 ms | p90 ms | p99 ms | 201 | 409   | 5xx          | client timeouts |
| ----------------------------------------------------- | ------- | ------ | ------ | ------ | --- | ----- | ------------ | --------------- |
| Constraint only                                       | 23      | 216    | 6,157  | 8,165  | 10  | 1,827 | **67**       | **96**          |
| + pool-timeout → 503, list reads without transactions | 30      | 181    | 5,116  | 8,229  | 10  | 1,830 | **50 × 503** | **110**         |
| + fast-path pre-check + per-provider advisory lock    | **286** | 151    | 213    | 396    | 10  | 1,990 | **0**        | **0**           |

Correctness held in every version (exactly 10 bookings created). What went wrong was latency:
simultaneous inserts into the same range waited on each other's uncommitted rows inside the
exclusion constraint and **deadlocked**; PostgreSQL only detects a deadlock after `deadlock_timeout`
(1 s), so waits cascaded, transactions held pool connections, and requests timed out or failed with
"unable to start a transaction". The fix:

1. **Fast path** — one indexed read rejects requests for already-taken time with 409 before any
   transaction starts (not a guarantee: two requests can both pass it).
2. **`pg_advisory_xact_lock(hashtext(providerId))`** at the start of the booking transaction —
   writers of one provider's schedule queue for milliseconds instead of deadlocking. The exclusion
   constraint remains the guarantee (ADR 0002).
3. Pool/transaction timeouts map to `503 SERVICE_BUSY` with `Retry-After` instead of 500;
   `DATABASE_POOL_MAX` is configurable.
