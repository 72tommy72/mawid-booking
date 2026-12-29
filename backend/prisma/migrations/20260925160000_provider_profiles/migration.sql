-- Provider profiles (business name, bio, address, coordinates, public phone) for the catalog and
-- "near me" search. Existing providers get a profile named after their account.

-- CreateTable
CREATE TABLE "ProviderProfile" (
    "userId" TEXT NOT NULL,
    "businessName" VARCHAR(120) NOT NULL,
    "bio" VARCHAR(2000),
    "city" VARCHAR(80),
    "area" VARCHAR(80),
    "addressLine" VARCHAR(200),
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "contactPhone" VARCHAR(20),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ProviderProfile_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "ProviderProfile_latitude_longitude_idx" ON "ProviderProfile"("latitude", "longitude");

-- AddForeignKey
ALTER TABLE "ProviderProfile" ADD CONSTRAINT "ProviderProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: every current provider gets a profile
INSERT INTO "ProviderProfile" ("userId", "businessName", "updatedAt")
SELECT id, name, CURRENT_TIMESTAMP FROM "User" WHERE role = 'PROVIDER';

-- Hand-written checks: coordinates come in pairs and are valid WGS 84
ALTER TABLE "ProviderProfile" ADD CONSTRAINT provider_profile_location_check CHECK (
    ("latitude" IS NULL) = ("longitude" IS NULL)
    AND ("latitude" IS NULL OR "latitude" BETWEEN -90 AND 90)
    AND ("longitude" IS NULL OR "longitude" BETWEEN -180 AND 180)
);
