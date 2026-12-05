-- Partner/consultant who submitted an onboarding application on the org's behalf.
ALTER TABLE "OnboardingApplication" ADD COLUMN IF NOT EXISTS "submittedByName" TEXT;
ALTER TABLE "OnboardingApplication" ADD COLUMN IF NOT EXISTS "submittedByEmail" TEXT;
