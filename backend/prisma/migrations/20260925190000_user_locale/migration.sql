-- Language of each user's emails and in-app notifications (English or Arabic).

-- CreateEnum
CREATE TYPE "Locale" AS ENUM ('en', 'ar');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "locale" "Locale" NOT NULL DEFAULT 'en';
