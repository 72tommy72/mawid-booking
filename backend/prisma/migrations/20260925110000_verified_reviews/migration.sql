-- Reviews are tied to a completed booking (P10-3): one review per booking, written by the
-- booking's customer about the booked service. Services keep rating aggregates.

-- ---------------------------------------------------------------------------------------------
-- Review: new columns, added nullable first so existing rows can be backfilled
-- ---------------------------------------------------------------------------------------------
ALTER TABLE "Review" ADD COLUMN "bookingId" TEXT,
ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "comment" SET DATA TYPE VARCHAR(1000) USING left("comment", 1000);

-- Prisma maintains updatedAt itself (no database default in the schema)
ALTER TABLE "Review" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- Backfill: each existing review gets its author's latest completed booking of that service.
-- The rules before this migration allowed one review per customer and service, so the newest
-- review of each (customer, service) pair takes the booking.
WITH latest_completed AS (
    SELECT DISTINCT ON ("customerId", "serviceId") id, "customerId", "serviceId"
    FROM "Booking"
    WHERE status = 'COMPLETED'
    ORDER BY "customerId", "serviceId", "startAt" DESC
),
newest_review AS (
    SELECT DISTINCT ON ("userId", "serviceId") id, "userId", "serviceId"
    FROM "Review"
    ORDER BY "userId", "serviceId", "createdAt" DESC
)
UPDATE "Review" r
SET "bookingId" = b.id
FROM newest_review n
JOIN latest_completed b ON b."customerId" = n."userId" AND b."serviceId" = n."serviceId"
WHERE r.id = n.id;

-- Reviews that no completed booking backs cannot be verified and are removed (only data
-- written under the original, unrestricted rules can be in this state).
DELETE FROM "Review" WHERE "bookingId" IS NULL;

ALTER TABLE "Review" ALTER COLUMN "bookingId" SET NOT NULL;

-- ---------------------------------------------------------------------------------------------
-- Service rating aggregates
-- ---------------------------------------------------------------------------------------------
ALTER TABLE "Service" ADD COLUMN "ratingAvg" DECIMAL(3,2),
ADD COLUMN "ratingCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "ratingSum" INTEGER NOT NULL DEFAULT 0;

UPDATE "Service" s
SET "ratingCount" = a.n, "ratingSum" = a.total, "ratingAvg" = round(a.total::numeric / a.n, 2)
FROM (SELECT "serviceId", count(*)::int AS n, sum(rating)::int AS total FROM "Review" GROUP BY "serviceId") a
WHERE s.id = a."serviceId";

-- ---------------------------------------------------------------------------------------------
-- Keys
-- ---------------------------------------------------------------------------------------------
-- CreateIndex
CREATE UNIQUE INDEX "Booking_id_customerId_serviceId_key" ON "Booking"("id", "customerId", "serviceId");

-- CreateIndex
CREATE UNIQUE INDEX "Review_bookingId_key" ON "Review"("bookingId");

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_bookingId_userId_serviceId_fkey" FOREIGN KEY ("bookingId", "userId", "serviceId") REFERENCES "Booking"("id", "customerId", "serviceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Hand-written checks (not expressible in the Prisma schema)
-- ---------------------------------------------------------------------------------------------
ALTER TABLE "Service" ADD CONSTRAINT service_rating_aggregate_check CHECK (
    "ratingCount" >= 0
    AND "ratingSum" BETWEEN "ratingCount" AND 5 * "ratingCount"
    AND (("ratingCount" = 0) = ("ratingAvg" IS NULL))
);
