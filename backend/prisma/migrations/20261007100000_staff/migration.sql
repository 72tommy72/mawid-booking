-- Multi-staff providers: staff members with their own services, weekly hours and time off. A booking
-- of a service with staff belongs to one staff member, and double booking is prevented per staff
-- member (per provider for bookings the provider serves themselves).

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "staffId" TEXT;

-- CreateTable
CREATE TABLE "StaffMember" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "title" VARCHAR(100),
    "bio" VARCHAR(1000),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "StaffMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffService" (
    "staffId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,

    CONSTRAINT "StaffService_pkey" PRIMARY KEY ("staffId","serviceId")
);

-- CreateTable
CREATE TABLE "StaffWorkingHours" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "weekday" "Weekday" NOT NULL,
    "startMinute" SMALLINT NOT NULL,
    "endMinute" SMALLINT NOT NULL,

    CONSTRAINT "StaffWorkingHours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffTimeOff" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "startAt" TIMESTAMPTZ(3) NOT NULL,
    "endAt" TIMESTAMPTZ(3) NOT NULL,
    "reason" VARCHAR(200),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffTimeOff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StaffMember_providerId_idx" ON "StaffMember"("providerId");

-- CreateIndex
CREATE INDEX "StaffService_serviceId_idx" ON "StaffService"("serviceId");

-- CreateIndex
CREATE INDEX "StaffWorkingHours_staffId_weekday_idx" ON "StaffWorkingHours"("staffId", "weekday");

-- CreateIndex
CREATE INDEX "StaffTimeOff_staffId_startAt_idx" ON "StaffTimeOff"("staffId", "startAt");

-- CreateIndex
CREATE INDEX "Booking_staffId_startAt_idx" ON "Booking"("staffId", "startAt");

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffMember"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffMember" ADD CONSTRAINT "StaffMember_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffService" ADD CONSTRAINT "StaffService_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffService" ADD CONSTRAINT "StaffService_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffWorkingHours" ADD CONSTRAINT "StaffWorkingHours_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffTimeOff" ADD CONSTRAINT "StaffTimeOff_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Hand-written (not expressible in the Prisma schema)
-- ---------------------------------------------------------------------------------------------

-- One calendar per staff member, or the provider's own calendar when no staff member serves.
-- Staff and user ids are distinct UUIDs, so they never collide in one key.
ALTER TABLE "Booking" DROP CONSTRAINT booking_no_overlap;
ALTER TABLE "Booking" ADD CONSTRAINT booking_no_overlap EXCLUDE USING gist (
    (COALESCE("staffId", "providerId")) WITH =,
    tstzrange("startAt", "blockedUntil", '[)') WITH &&
) WHERE (status IN ('AWAITING_PAYMENT', 'PENDING', 'CONFIRMED'));
-- Recreated after it, so a request that collides with both reports the taken slot first, as before.
ALTER TABLE "Booking" DROP CONSTRAINT booking_customer_no_overlap;
ALTER TABLE "Booking" ADD CONSTRAINT booking_customer_no_overlap EXCLUDE USING gist (
    "customerId" WITH =,
    tstzrange("startAt", "endAt", '[)') WITH &&
) WHERE (status IN ('AWAITING_PAYMENT', 'PENDING', 'CONFIRMED'));

ALTER TABLE "StaffWorkingHours"
    ADD CONSTRAINT staff_working_hours_range CHECK ("startMinute" >= 0 AND "endMinute" <= 1440 AND "startMinute" < "endMinute"),
    ADD CONSTRAINT staff_working_hours_no_overlap EXCLUDE USING gist (
        "staffId" WITH =,
        "weekday" WITH =,
        int4range("startMinute", "endMinute") WITH &&
    );
ALTER TABLE "StaffTimeOff" ADD CONSTRAINT staff_time_off_range CHECK ("endAt" > "startAt");

-- A booking's staff member works for the booking's provider.
CREATE FUNCTION booking_staff_of_provider() RETURNS trigger AS $$
BEGIN
    IF NEW."staffId" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "StaffMember" WHERE id = NEW."staffId" AND "providerId" = NEW."providerId"
    ) THEN
        RAISE EXCEPTION 'staff member % does not work for provider %', NEW."staffId", NEW."providerId"
            USING ERRCODE = '23514', CONSTRAINT = 'booking_staff_of_provider';
    END IF;
    RETURN NEW;
END
$$ LANGUAGE plpgsql;
CREATE TRIGGER booking_staff_of_provider BEFORE INSERT OR UPDATE OF "staffId", "providerId" ON "Booking"
    FOR EACH ROW EXECUTE FUNCTION booking_staff_of_provider();

-- A staff member performs only services of their own provider.
CREATE FUNCTION staff_service_same_provider() RETURNS trigger AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "StaffMember" m JOIN "Service" s ON s."providerId" = m."providerId"
        WHERE m.id = NEW."staffId" AND s.id = NEW."serviceId"
    ) THEN
        RAISE EXCEPTION 'staff member % and service % belong to different providers', NEW."staffId", NEW."serviceId"
            USING ERRCODE = '23514', CONSTRAINT = 'staff_service_same_provider';
    END IF;
    RETURN NEW;
END
$$ LANGUAGE plpgsql;
CREATE TRIGGER staff_service_same_provider BEFORE INSERT OR UPDATE ON "StaffService"
    FOR EACH ROW EXECUTE FUNCTION staff_service_same_provider();
