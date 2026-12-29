-- New enum values for prepaid bookings (P10-7). Kept in their own migration: PostgreSQL cannot use
-- a value added by ALTER TYPE in the transaction that added it, and the next migration does.

-- AlterEnum
ALTER TYPE "BookingStatus" ADD VALUE 'AWAITING_PAYMENT' BEFORE 'PENDING';

-- AlterEnum
ALTER TYPE "BookingEventType" ADD VALUE 'PAID';
ALTER TYPE "BookingEventType" ADD VALUE 'REFUNDED';
