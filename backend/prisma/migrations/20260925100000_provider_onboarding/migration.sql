-- CreateEnum
CREATE TYPE "ApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "ProviderApplication" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "businessName" VARCHAR(120) NOT NULL,
    "message" VARCHAR(1000),
    "timezone" VARCHAR(64) NOT NULL,
    "status" "ApplicationStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "decisionReason" VARCHAR(500),
    "reviewedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProviderApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "action" VARCHAR(100) NOT NULL,
    "targetType" VARCHAR(50) NOT NULL,
    "targetId" TEXT NOT NULL,
    "details" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProviderApplication_status_createdAt_idx" ON "ProviderApplication"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ProviderApplication_userId_createdAt_idx" ON "ProviderApplication"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_targetType_targetId_createdAt_idx" ON "AuditLog"("targetType", "targetId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_createdAt_idx" ON "AuditLog"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- AddForeignKey
ALTER TABLE "ProviderApplication" ADD CONSTRAINT "ProviderApplication_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderApplication" ADD CONSTRAINT "ProviderApplication_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Hand-written (not expressible in the Prisma schema)
-- ---------------------------------------------------------------------------------------------

-- At most one PENDING application per user. An equality-only exclusion constraint is a partial
-- unique constraint, and like the booking constraints it is excluded from the CI drift check.
ALTER TABLE "ProviderApplication" ADD CONSTRAINT provider_application_one_pending
    EXCLUDE USING btree ("userId" WITH =) WHERE (status = 'PENDING');

-- A decided application records when it was decided, and a rejection says why.
ALTER TABLE "ProviderApplication" ADD CONSTRAINT provider_application_decided_check
    CHECK ((status = 'PENDING') = ("reviewedAt" IS NULL));
ALTER TABLE "ProviderApplication" ADD CONSTRAINT provider_application_reason_check
    CHECK (status <> 'REJECTED' OR "decisionReason" IS NOT NULL);
