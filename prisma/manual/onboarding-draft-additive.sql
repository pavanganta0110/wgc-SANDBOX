-- Unfinished Get Started applications. Additive and idempotent; `prisma db push` creates the same table at build time.
CREATE TABLE IF NOT EXISTS "OnboardingDraft" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "organizationName" TEXT,
  "contactName" TEXT,
  "contactPhone" TEXT,
  "step" INTEGER NOT NULL DEFAULT 1,
  "data" JSONB NOT NULL,
  "partnerCode" TEXT,
  "partnerReference" TEXT,
  "editTokenHash" TEXT NOT NULL,
  "emailTokenHash" TEXT,
  "reminderSentAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OnboardingDraft_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "OnboardingDraft_editTokenHash_key" ON "OnboardingDraft"("editTokenHash");
CREATE UNIQUE INDEX IF NOT EXISTS "OnboardingDraft_emailTokenHash_key" ON "OnboardingDraft"("emailTokenHash");
CREATE INDEX IF NOT EXISTS "OnboardingDraft_email_idx" ON "OnboardingDraft"("email");
CREATE INDEX IF NOT EXISTS "OnboardingDraft_completedAt_lastActivityAt_idx" ON "OnboardingDraft"("completedAt", "lastActivityAt");
