-- Fund credit: a team member credited for gifts given to a fund.
-- Additive only (one nullable column). Apply to sandbox first; never run
-- against production without review. `npm run build` applies the same change
-- via `prisma db push` on production-environment builds.

ALTER TABLE "Fund" ADD COLUMN IF NOT EXISTS "creditedUserId" TEXT;
