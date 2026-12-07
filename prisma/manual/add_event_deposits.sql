-- Event deposits: additive only. Apply to the database before deploying.
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "depositCents" INTEGER;
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "balanceDueAt" TIMESTAMP(3);
ALTER TABLE "EventRegistration" ADD COLUMN IF NOT EXISTS "balanceCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "EventRegistration" ADD COLUMN IF NOT EXISTS "balanceDueAt" TIMESTAMP(3);
ALTER TABLE "EventRegistration" ADD COLUMN IF NOT EXISTS "balanceToken" TEXT;
ALTER TABLE "EventRegistration" ADD COLUMN IF NOT EXISTS "balancePaymentId" TEXT;
ALTER TABLE "EventRegistration" ADD COLUMN IF NOT EXISTS "balancePaidAt" TIMESTAMP(3);
ALTER TABLE "EventRegistration" ADD COLUMN IF NOT EXISTS "balanceFailedPaymentId" TEXT;
ALTER TABLE "EventRegistration" ADD COLUMN IF NOT EXISTS "balanceAttemptId" TEXT;
ALTER TABLE "EventRegistration" ADD COLUMN IF NOT EXISTS "balanceAttemptAt" TIMESTAMP(3);
ALTER TABLE "EventRegistration" ADD COLUMN IF NOT EXISTS "balanceReminderSentAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "EventRegistration_balanceToken_key" ON "EventRegistration"("balanceToken");
