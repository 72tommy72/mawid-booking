-- Codes sent to one number, whatever the account: the cap against SMS flooding counts them.

-- CreateIndex
CREATE INDEX "PhoneVerification_phone_createdAt_idx" ON "PhoneVerification"("phone", "createdAt");
