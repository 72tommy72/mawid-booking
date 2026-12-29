-- New one-time token purpose for confirming a changed email address. Its own migration: a new enum
-- value cannot be used in the transaction that adds it (the CHECK in the next migration uses it).

-- AlterEnum
ALTER TYPE "TokenPurpose" ADD VALUE 'EMAIL_CHANGE';
