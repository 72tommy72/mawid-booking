-- P2-1: scheduling model (audit F-09, F-27, F-28)
--
-- Bookings move from "one-shot weekly Availability row + creation timestamp" to real
-- appointments with startAt/endAt. Existing Booking rows cannot be converted: their only
-- timestamp was the creation time, not the appointment time (F-09), so they are removed.
-- Every other table keeps its data.

-- Enums
CREATE TYPE "BookingEventType" AS ENUM ('CREATED', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'COMPLETED', 'NO_SHOW', 'EXPIRED', 'RESCHEDULED');
ALTER TYPE "BookingStatus" ADD VALUE 'REJECTED';
ALTER TYPE "BookingStatus" ADD VALUE 'EXPIRED';
ALTER TYPE "BookingStatus" ADD VALUE 'NO_SHOW';

-- Timestamps become timestamptz. Prisma stored UTC in "timestamp without time zone",
-- so the values are reinterpreted AT TIME ZONE 'UTC' (a plain type change would use the session zone).
-- Assumes the server TimeZone was UTC (the postgres Docker image default): with another server
-- zone, rows filled by DEFAULT CURRENT_TIMESTAMP held local wall-clock time instead of UTC.
ALTER TABLE "User"
    ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC',
    ALTER COLUMN "updatedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "updatedAt" AT TIME ZONE 'UTC',
    ADD COLUMN "timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC';
ALTER TABLE "Review"
    ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC';

-- Service: minutes renamed, money becomes exact, scheduling/policy settings added
ALTER TABLE "Service" RENAME COLUMN "duration" TO "durationMin";
ALTER TABLE "Service"
    ALTER COLUMN "name" SET DATA TYPE VARCHAR(120),
    ALTER COLUMN "price" SET DATA TYPE DECIMAL(10,2) USING round("price"::numeric, 2),
    ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC',
    ALTER COLUMN "updatedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "updatedAt" AT TIME ZONE 'UTC',
    ADD COLUMN "bufferMin" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "currency" CHAR(3) NOT NULL DEFAULT 'EGP',
    ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "autoConfirm" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "cancellationCutoffHours" INTEGER NOT NULL DEFAULT 24;

-- Booking: see header. Remove unconvertible rows, then reshape.
DELETE FROM "Booking";
ALTER TABLE "Booking" DROP CONSTRAINT "Booking_availabilityId_fkey";
ALTER TABLE "Booking" RENAME COLUMN "userId" TO "customerId";
ALTER TABLE "Booking" RENAME CONSTRAINT "Booking_userId_fkey" TO "Booking_customerId_fkey";
ALTER TABLE "Booking"
    DROP COLUMN "availabilityId",
    DROP COLUMN "date",
    ADD COLUMN "startAt" TIMESTAMPTZ(3) NOT NULL,
    ADD COLUMN "endAt" TIMESTAMPTZ(3) NOT NULL,
    ADD COLUMN "blockedUntil" TIMESTAMPTZ(3) NOT NULL,
    ADD COLUMN "priceAmount" DECIMAL(10,2) NOT NULL,
    ADD COLUMN "currency" CHAR(3) NOT NULL,
    ADD COLUMN "confirmedAt" TIMESTAMPTZ(3),
    ADD COLUMN "cancelledAt" TIMESTAMPTZ(3),
    ADD COLUMN "cancelledById" TEXT,
    ADD COLUMN "cancelReason" VARCHAR(500),
    ADD COLUMN "completedAt" TIMESTAMPTZ(3),
    ALTER COLUMN "notes" SET DATA TYPE VARCHAR(500),
    ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC',
    ALTER COLUMN "updatedAt" SET DATA TYPE TIMESTAMPTZ(3) USING "updatedAt" AT TIME ZONE 'UTC';

-- The one-shot weekly windows are replaced by WorkingHours + TimeOff
ALTER TABLE "Availability" DROP CONSTRAINT "Availability_providerId_fkey";
DROP TABLE "Availability";

CREATE TABLE "WorkingHours" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "weekday" "Weekday" NOT NULL,
    "startMinute" SMALLINT NOT NULL,
    "endMinute" SMALLINT NOT NULL,

    CONSTRAINT "WorkingHours_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TimeOff" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "startAt" TIMESTAMPTZ(3) NOT NULL,
    "endAt" TIMESTAMPTZ(3) NOT NULL,
    "reason" VARCHAR(200),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimeOff_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BookingEvent" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "type" "BookingEventType" NOT NULL,
    "fromStatus" "BookingStatus",
    "toStatus" "BookingStatus",
    "actorId" TEXT,
    "reason" VARCHAR(500),
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookingEvent_pkey" PRIMARY KEY ("id")
);

-- Indexes (each serves a query: provider schedule, customer history, FK checks)
CREATE INDEX "WorkingHours_providerId_weekday_idx" ON "WorkingHours"("providerId", "weekday");
CREATE INDEX "TimeOff_providerId_startAt_idx" ON "TimeOff"("providerId", "startAt");
CREATE INDEX "BookingEvent_bookingId_createdAt_idx" ON "BookingEvent"("bookingId", "createdAt");
CREATE INDEX "Booking_customerId_startAt_idx" ON "Booking"("customerId", "startAt");
CREATE INDEX "Booking_providerId_startAt_idx" ON "Booking"("providerId", "startAt");
CREATE INDEX "Booking_serviceId_idx" ON "Booking"("serviceId");
CREATE INDEX "Service_providerId_idx" ON "Service"("providerId");

-- Foreign keys
ALTER TABLE "WorkingHours" ADD CONSTRAINT "WorkingHours_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TimeOff" ADD CONSTRAINT "TimeOff_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BookingEvent" ADD CONSTRAINT "BookingEvent_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BookingEvent" ADD CONSTRAINT "BookingEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
