# ADR 0002 — Prevent double booking with a PostgreSQL exclusion constraint

- Status: accepted
- Date: 2026-09-24
- Amended by [ADR 0013](0013-staff-calendars.md): with staff, the provider constraint keys on `COALESCE("staffId", "providerId")` (one calendar per staff member).

## Context

The original booking flow read an `isAvailable` flag, inserted a booking, then flipped the
flag in a separate statement (audit F-10). Two concurrent requests both saw `true` and both
succeeded. Overlapping availability windows allowed double booking even without concurrency
(F-11). Wrapping the old code in a transaction would not have helped: under READ COMMITTED
both transactions' reads still see the old value.

## Decision

Model bookings as time ranges (`startAt`, `endAt`, `blockedUntil = endAt + service buffer`)
and let PostgreSQL enforce the invariant:

```sql
ALTER TABLE "Booking" ADD CONSTRAINT booking_no_overlap EXCLUDE USING gist (
  "providerId" WITH =,
  tstzrange("startAt", "blockedUntil", '[)') WITH &&
) WHERE (status IN ('PENDING', 'CONFIRMED'));
```

A violation (SQLSTATE 23P01) is mapped to `409 SLOT_TAKEN`. The application still validates
working hours and time off, but correctness under concurrency does not depend on it.

Concurrent inserts that hit the constraint can also **deadlock**: each transaction's constraint check
waits for the other's uncommitted row, and PostgreSQL aborts one of them (40P01, Prisma P2034).
`withTransaction()` retries such transient aborts (and serialization failures) up to 4 times with jittered
backoff; the retried request then sees the committed winner and answers `409 SLOT_TAKEN`. A conflict
that survives the retries maps to `409 TRANSACTION_CONFLICT`. This was found by the concurrency suite
(20 parallel requests, repeated rounds) before it was handled — an early version of this ADR wrongly
stated that no retry was needed.

**Update (P10-7).** Prepaid bookings hold their slot while the customer pays, so the predicate is now
`status IN ('AWAITING_PAYMENT', 'PENDING', 'CONFIRMED')` for both constraints (see ADR 0005). An overdue
hold is released under the provider lock by whoever needs the time, so it never blocks a new booking.

## Alternatives considered

| Option                                                    | Why not                                                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Conditional update of a "slot" row + partial unique index | Works only for pre-materialized slots; weak fit for variable durations and buffers               |
| `SERIALIZABLE` + retry on 40001                           | Correct, but needs a retry loop and aborts more under load; the invariant stays implicit in code |
| `SELECT … FOR UPDATE` on the provider row                 | Correct, but serializes all bookings of a provider and lives in code, not in the schema          |
| Redis / Redlock                                           | Adds infrastructure and failure modes; PostgreSQL is already the single source of truth          |

## Consequences

- Holds for any number of API instances; application-level locking is not needed for correctness.
- Under heavy contention the constraint is correct but slow (deadlocks detected after 1 s). The booking
  transaction therefore takes `pg_advisory_xact_lock(hashtext(providerId))` first, so writers of one
  provider queue instead of deadlocking, and a fast-path indexed read rejects already-taken time before
  any transaction starts. Measured in docs/performance.md (P6-3): contention p99 8.2 s → 0.4 s, 5xx → 0.
- Half-open ranges allow back-to-back appointments.
- Cancelled, rejected and expired bookings stop blocking time automatically (partial predicate),
  so there is no "release the slot" step to forget; rescheduling is checked by the same constraint.
- Needs the `btree_gist` extension and a hand-written migration (Prisma cannot express it).
  `schema.prisma` documents it in a header comment; Prisma's diff ignores it, so `migrate dev`
  never tries to drop it.
- A concurrency test (`test/booking.concurrency.test.ts`) fires parallel requests and asserts
  exactly one succeeds (`CONCURRENCY_ROUNDS=30 npm test` for a longer soak).
