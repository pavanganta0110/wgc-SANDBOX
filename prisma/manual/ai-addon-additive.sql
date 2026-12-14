-- The paid Ask WGC add-on. Additive and idempotent; `prisma db push` creates the same table at build time.
CREATE TABLE IF NOT EXISTS "AiAddonSubscription" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'NOT_STARTED',
  "monthlyAmountCents" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "finixSubscriptionId" TEXT,
  "pastFinixSubscriptionIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "billingIdentityId" TEXT,
  "billingPaymentInstrumentId" TEXT,
  "termsAcceptedAt" TIMESTAMP(3),
  "termsVersion" TEXT,
  "createdByUserId" TEXT,
  "lastChargeAt" TIMESTAMP(3),
  "pastDueAt" TIMESTAMP(3),
  "gracePeriodEndsAt" TIMESTAMP(3),
  "canceledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiAddonSubscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "AiAddonSubscription_organizationId_key" ON "AiAddonSubscription"("organizationId");
CREATE UNIQUE INDEX IF NOT EXISTS "AiAddonSubscription_finixSubscriptionId_key" ON "AiAddonSubscription"("finixSubscriptionId");

-- The card an organization adds for this add-on when it has none on its WGC subscription.
ALTER TABLE "AiAddonSubscription" ADD COLUMN IF NOT EXISTS "cardBrand" TEXT;
ALTER TABLE "AiAddonSubscription" ADD COLUMN IF NOT EXISTS "cardLast4" TEXT;

-- A cancelled add-on keeps working until the end of the month already paid for.
ALTER TABLE "AiAddonSubscription" ADD COLUMN IF NOT EXISTS "accessEndsAt" TIMESTAMP(3);

-- First sign-up only: the end of the free days.
ALTER TABLE "AiAddonSubscription" ADD COLUMN IF NOT EXISTS "trialEndsAt" TIMESTAMP(3);
