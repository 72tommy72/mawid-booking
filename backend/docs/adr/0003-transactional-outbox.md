# ADR 0003 — Background work through a transactional outbox in PostgreSQL

- Status: accepted
- Date: 2026-09-25

## Context

Booking changes must notify people (emails now, maybe push later) and time-based transitions must run
(reminders, auto-completion, expiry). Sending email inside the request couples response time and
success to SMTP, and — worse — an email can go out for a change that is then rolled back, or be lost
when the process dies right after commit.

## Decision

A `Job` table is the queue. `enqueue(tx, name, payload)` inserts a row **with the transaction client of
the change that causes it**, so the job exists if and only if the change commits (transactional
outbox). A separate worker process (`npm run worker`) drains it:

```sql
UPDATE "Job" SET status = 'RUNNING', attempts = attempts + 1, "lockedUntil" = now() + 5 min
WHERE id IN (SELECT id FROM "Job"
             WHERE (status = 'PENDING' AND "runAt" <= now()) OR (status = 'RUNNING' AND "lockedUntil" < now())
             ORDER BY "runAt" LIMIT n FOR UPDATE SKIP LOCKED)
RETURNING …
```

- `SKIP LOCKED` lets any number of workers poll without taking the same job.
- The lease (`lockedUntil`) makes a job claimable again if its worker died.
- Failures retry with exponential backoff (15 s … 1 h) and dead-letter as `FAILED` after `maxAttempts`.
- Delivery is at-least-once; handlers are idempotent or fan out into smaller idempotent jobs.
- Periodic tasks (reminders, expiry, completion, cleanup) run in the worker and are idempotent claims
  (conditional updates), so several workers can run them.

## Alternatives considered

| Option                    | Why not (for this service)                                                                                                                                                                                              |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Send email in the request | Couples latency/success to SMTP; emails for rolled-back changes; lost emails on crash                                                                                                                                   |
| BullMQ                    | Needs Redis only for jobs; enqueue cannot join the database transaction                                                                                                                                                 |
| pg-boss                   | Good fit in principle (PostgreSQL-based); v12 is ESM-only (this service is CommonJS under Jest) and a transactional `send` needs an adapter over Prisma's interactive transaction. The outbox needed here is ~150 lines |
| RabbitMQ                  | No multi-service messaging in this system                                                                                                                                                                               |

## Consequences

- No new infrastructure; the queue is backed up, migrated and inspected like any other table.
- Throughput is bounded by PostgreSQL polling — ample for notification volumes of a booking system.
  If job volume ever grows by orders of magnitude, the `enqueue()`/handler interfaces allow swapping
  the runner for pg-boss or BullMQ without touching business code.
