-- Provider coupons (percentage or amount off, limits, validity) with their redemptions, the discount
-- on bookings, and who requested a refund (partial refunds by providers and admins).

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "couponId" TEXT,
ADD COLUMN     "discountAmount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Refund" ADD COLUMN     "requestedById" TEXT;

-- CreateTable
CREATE TABLE "Coupon" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "percentOff" INTEGER,
    "amountOff" DECIMAL(10,2),
    "serviceId" TEXT,
    "validFrom" TIMESTAMPTZ(3),
    "validUntil" TIMESTAMPTZ(3),
    "maxRedemptions" INTEGER,
    "maxPerCustomer" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Coupon_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CouponRedemption" (
    "id" TEXT NOT NULL,
    "couponId" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "discount" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CouponRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Coupon_providerId_code_key" ON "Coupon"("providerId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "CouponRedemption_bookingId_key" ON "CouponRedemption"("bookingId");

-- CreateIndex
CREATE INDEX "CouponRedemption_couponId_customerId_idx" ON "CouponRedemption"("couponId", "customerId");

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "Coupon"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CouponRedemption" ADD CONSTRAINT "CouponRedemption_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "Coupon"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CouponRedemption" ADD CONSTRAINT "CouponRedemption_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CouponRedemption" ADD CONSTRAINT "CouponRedemption_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written checks: a coupon is either a percentage or an amount, with sane limits, and a discount
-- never makes a price negative
ALTER TABLE "Coupon" ADD CONSTRAINT coupon_kind_check CHECK (
    ("percentOff" IS NULL) <> ("amountOff" IS NULL)
    AND ("percentOff" IS NULL OR "percentOff" BETWEEN 1 AND 100)
    AND ("amountOff" IS NULL OR "amountOff" > 0)
);
ALTER TABLE "Coupon" ADD CONSTRAINT coupon_limits_check CHECK (
    ("maxRedemptions" IS NULL OR "maxRedemptions" > 0)
    AND "maxPerCustomer" > 0
    AND ("validFrom" IS NULL OR "validUntil" IS NULL OR "validFrom" < "validUntil")
);
ALTER TABLE "Coupon" ADD CONSTRAINT coupon_code_check CHECK ("code" ~ '^[A-Z0-9_-]{3,30}$');
ALTER TABLE "Booking" ADD CONSTRAINT booking_discount_check CHECK ("discountAmount" >= 0 AND "priceAmount" >= 0);
ALTER TABLE "CouponRedemption" ADD CONSTRAINT coupon_redemption_discount_check CHECK ("discount" > 0);
