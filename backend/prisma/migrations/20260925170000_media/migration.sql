-- Uploaded images (avatars, service photos) stored as WebP variants in the media storage.

-- CreateEnum
CREATE TYPE "MediaKind" AS ENUM ('AVATAR', 'SERVICE_IMAGE');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "avatarId" TEXT;

-- CreateTable
CREATE TABLE "Media" (
    "id" TEXT NOT NULL,
    "kind" "MediaKind" NOT NULL,
    "ownerId" TEXT NOT NULL,
    "serviceId" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "key" VARCHAR(200) NOT NULL,
    "thumbKey" VARCHAR(200) NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Media_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Media_key_key" ON "Media"("key");

-- CreateIndex
CREATE UNIQUE INDEX "Media_thumbKey_key" ON "Media"("thumbKey");

-- CreateIndex
CREATE INDEX "Media_serviceId_position_idx" ON "Media"("serviceId", "position");

-- CreateIndex
CREATE INDEX "Media_ownerId_idx" ON "Media"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "User_avatarId_key" ON "User"("avatarId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_avatarId_fkey" FOREIGN KEY ("avatarId") REFERENCES "Media"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Media" ADD CONSTRAINT "Media_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Media" ADD CONSTRAINT "Media_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written checks: only service images belong to a service, and sizes and order are sane
ALTER TABLE "Media" ADD CONSTRAINT media_shape_check CHECK (
    ("kind" = 'SERVICE_IMAGE') = ("serviceId" IS NOT NULL)
    AND "position" >= 0
    AND "width" > 0 AND "height" > 0 AND "bytes" > 0
);
