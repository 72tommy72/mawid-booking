-- Account self-service: email change (the pending address lives on its token) and account deletion
-- (personal data erased, the row kept for the history of the other party).

-- AlterTable
ALTER TABLE "OneTimeToken" ADD COLUMN     "newEmail" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "deletedAt" TIMESTAMPTZ(3);

-- Hand-written checks: an email change token carries the new address and only it does, and a deleted account is never active
ALTER TABLE "OneTimeToken" ADD CONSTRAINT one_time_token_new_email_check CHECK (
    ("purpose" = 'EMAIL_CHANGE') = ("newEmail" IS NOT NULL)
);
ALTER TABLE "User" ADD CONSTRAINT user_deleted_inactive_check CHECK ("deletedAt" IS NULL OR NOT "isActive");
