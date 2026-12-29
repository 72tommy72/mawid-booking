-- Catalog categories (clinics, barbers, fitness, …) managed by admins, with names in both UI languages.

-- AlterTable
ALTER TABLE "Service" ADD COLUMN     "categoryId" TEXT;

-- CreateTable
CREATE TABLE "Category" (
    "id" TEXT NOT NULL,
    "slug" VARCHAR(60) NOT NULL,
    "nameEn" VARCHAR(80) NOT NULL,
    "nameAr" VARCHAR(80) NOT NULL,
    "icon" VARCHAR(40),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Category_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Category_slug_key" ON "Category"("slug");

-- CreateIndex
CREATE INDEX "Service_categoryId_idx" ON "Service"("categoryId");

-- AddForeignKey
ALTER TABLE "Service" ADD CONSTRAINT "Service_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written: slugs are lowercase words joined by hyphens (they appear in URLs)
ALTER TABLE "Category" ADD CONSTRAINT category_slug_format CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
