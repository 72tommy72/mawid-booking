-- A refund whose outcome the provider did not report (a timeout after the request was sent) is
-- UNKNOWN: it still counts against what can be refunded until someone settles it.

-- AlterEnum
ALTER TYPE "RefundStatus" ADD VALUE 'UNKNOWN';
