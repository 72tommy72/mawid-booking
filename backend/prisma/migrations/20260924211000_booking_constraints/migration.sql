-- P2-2: invariants enforced by PostgreSQL itself (audit F-10, F-11, G.4).
-- Prisma's schema language cannot express these, so this migration is hand-written.
-- See docs/adr/0002-double-booking-exclusion-constraint.md.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- A provider can never hold two active bookings whose blocked time overlaps.
-- [startAt, blockedUntil) is half-open, so back-to-back appointments are allowed.
-- Only PENDING/CONFIRMED bookings block time: cancelling (or rejecting/expiring) frees it
-- with no separate "release the slot" step to forget.
ALTER TABLE "Booking"
    ADD CONSTRAINT booking_time_range CHECK ("endAt" > "startAt" AND "blockedUntil" >= "endAt"),
    ADD CONSTRAINT booking_no_overlap EXCLUDE USING gist (
        "providerId" WITH =,
        tstzrange("startAt", "blockedUntil", '[)') WITH &&
    ) WHERE (status IN ('PENDING', 'CONFIRMED'));

-- Weekly working windows of a provider must not overlap on the same weekday.
ALTER TABLE "WorkingHours"
    ADD CONSTRAINT working_hours_range CHECK ("startMinute" >= 0 AND "endMinute" <= 1440 AND "startMinute" < "endMinute"),
    ADD CONSTRAINT working_hours_no_overlap EXCLUDE USING gist (
        "providerId" WITH =,
        "weekday" WITH =,
        int4range("startMinute", "endMinute") WITH &&
    );

ALTER TABLE "TimeOff" ADD CONSTRAINT time_off_range CHECK ("endAt" > "startAt");

ALTER TABLE "Service"
    ADD CONSTRAINT service_duration_positive CHECK ("durationMin" > 0),
    ADD CONSTRAINT service_buffer_non_negative CHECK ("bufferMin" >= 0),
    ADD CONSTRAINT service_price_non_negative CHECK ("price" >= 0),
    ADD CONSTRAINT service_cutoff_non_negative CHECK ("cancellationCutoffHours" >= 0);

ALTER TABLE "Review" ADD CONSTRAINT review_rating_range CHECK ("rating" BETWEEN 1 AND 5);
