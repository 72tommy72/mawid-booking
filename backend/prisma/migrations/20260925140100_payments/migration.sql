-- Prepaid bookings (P10-7): payments, refunds, webhook deduplication and idempotency keys.
-- A booking of a prepaid service is created AWAITING_PAYMENT and holds its slot until
-- holdExpiresAt, so the overlap constraints now include that status.

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('REQUIRES_PAYMENT', 'SUCCEEDED', 'CANCELED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "holdExpiresAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "Service" ADD COLUMN     "requiresPrepayment" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "providerRef" VARCHAR(255),
    "clientSecret" VARCHAR(255),
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'REQUIRES_PAYMENT',
    "amountRefunded" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "lastError" VARCHAR(500),
    "succeededAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Refund" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "reason" VARCHAR(200) NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'PENDING',
    "providerRef" VARCHAR(255),
    "lastError" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookEvent" (
    "id" TEXT NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "eventId" VARCHAR(255) NOT NULL,
    "type" VARCHAR(100) NOT NULL,
    "payload" JSONB NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMPTZ(3),

    CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyKey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "responseStatus" INTEGER,
    "responseBody" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Payment_bookingId_key" ON "Payment"("bookingId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_providerRef_key" ON "Payment"("providerRef");

-- CreateIndex
CREATE INDEX "Payment_status_createdAt_idx" ON "Payment"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Refund_providerRef_key" ON "Refund"("providerRef");

-- CreateIndex
CREATE INDEX "Refund_paymentId_idx" ON "Refund"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "WebhookEvent_provider_eventId_key" ON "WebhookEvent"("provider", "eventId");

-- CreateIndex
CREATE INDEX "IdempotencyKey_createdAt_idx" ON "IdempotencyKey"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "IdempotencyKey_userId_key_key" ON "IdempotencyKey"("userId", "key");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IdempotencyKey" ADD CONSTRAINT "IdempotencyKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Hand-written (not expressible in the Prisma schema)
-- ---------------------------------------------------------------------------------------------

-- A held slot is a taken slot: the double-booking guarantees cover AWAITING_PAYMENT too.
ALTER TABLE "Booking" DROP CONSTRAINT booking_no_overlap;
ALTER TABLE "Booking" ADD CONSTRAINT booking_no_overlap EXCLUDE USING gist (
    "providerId" WITH =,
    tstzrange("startAt", "blockedUntil", '[)') WITH &&
) WHERE (status IN ('AWAITING_PAYMENT', 'PENDING', 'CONFIRMED'));

ALTER TABLE "Booking" DROP CONSTRAINT booking_customer_no_overlap;
ALTER TABLE "Booking" ADD CONSTRAINT booking_customer_no_overlap EXCLUDE USING gist (
    "customerId" WITH =,
    tstzrange("startAt", "endAt", '[)') WITH &&
) WHERE (status IN ('AWAITING_PAYMENT', 'PENDING', 'CONFIRMED'));

-- A hold always has an end.
ALTER TABLE "Booking" ADD CONSTRAINT booking_hold_expiry_check
    CHECK (status <> 'AWAITING_PAYMENT' OR "holdExpiresAt" IS NOT NULL);

ALTER TABLE "Payment" ADD CONSTRAINT payment_amounts_check
    CHECK ("amount" >= 0 AND "amountRefunded" >= 0 AND "amountRefunded" <= "amount");
ALTER TABLE "Payment" ADD CONSTRAINT payment_succeeded_at_check
    CHECK (status NOT IN ('SUCCEEDED', 'REFUNDED') OR "succeededAt" IS NOT NULL);
ALTER TABLE "Payment" ADD CONSTRAINT payment_currency_format CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "Refund" ADD CONSTRAINT refund_amount_positive CHECK ("amount" > 0);
