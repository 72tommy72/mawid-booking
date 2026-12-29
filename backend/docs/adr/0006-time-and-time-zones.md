# ADR 0006 — Instants in UTC, working hours in the provider's time zone

- Status: accepted
- Date: 2026-09-24

## Context

Providers think in local wall-clock time ("Sundays 09:00–13:00"), customers may be elsewhere, and Egypt
observes daylight-saving time again. The original model stored `date` and `time` strings, compared them
as text and ignored time zones (audit F-12).

## Decision

- **Every instant is a `timestamptz`** (`startAt`, `endAt`, `blockedUntil`, …), exchanged as ISO-8601 with an
  explicit offset (`2030-01-07T08:00:00Z`). Requests without an offset are rejected.
- **Working hours are local**: minutes since local midnight per weekday, interpreted in the provider's IANA
  time zone (`User.timezone`, validated). Slot generation converts each local window to instants for each
  date with Luxon, so a DST change moves the instants and never the wall-clock hours. A window lasts the real
  time between its local ends: 01:00–05:00 is three hours on a spring-forward night and five on a fall-back
  night, where "02:00" appears twice as two distinct instants (both cases are unit-tested).
- **Slots are a grid** (`SLOT_STEP_MINUTES`) inside working hours, minus time off and active bookings
  (including buffers), within the lead time and the booking horizon. The API returns both the instant
  (`startAt`, to send back) and the local time (`start`, to display).
- **Database sessions run in UTC** (`-c TimeZone=UTC` on every connection). The pg driver adapter reads and
  writes timestamps as if the session were UTC; on a server with another default zone every stored instant
  shifted silently. A test database deliberately set to `Asia/Tokyo` keeps this honest.
- **Time is injected**: `clock.now()` everywhere in domain code, frozen in tests. Rules that compare with
  database timestamps (idempotency abandonment, hold expiry) store their own `createdAt` from the same clock.

## Consequences

- Day boundaries in queries ("today", "next 7 days") are computed in the provider's zone before querying.
- Changing a provider's time zone moves their future availability; existing bookings keep their instants.
- Emails and notifications format times in the provider's zone and name it ("10:00 (Africa/Cairo)").
