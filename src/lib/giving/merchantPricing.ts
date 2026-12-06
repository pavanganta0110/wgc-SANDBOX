import { prisma } from "@/lib/prisma";
import { applyRecurringFeeProfile, planRecurringFeeProfile, subscriptionRates } from "@/lib/finix/recurringFeeProfile";
import { DEFAULT_RATES, FeeRates, parseFeeRates, RATE_FIELDS, raisedRates } from "./feeRates";
import { getFeeRates, getStoredRates } from "./merchantRates";

/** Setting an organization's rates (WGC staff only; the callers check that). Rows are added, never edited. */

// Terms §8: an organization gets 30 days' notice of a higher fee.
const NOTICE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export class PricingError extends Error {}

/**
 * Days of notice a higher fee needs. PRICING_NOTICE_DAYS can shorten it for
 * testing, and only where Finix is its sandbox.
 */
export function noticeDays(): number {
  const value = process.env.PRICING_NOTICE_DAYS?.trim();
  const sandbox = process.env.NEXT_PUBLIC_FINIX_ENV !== "live" && (process.env.FINIX_BASE_URL || "https://api-sandbox.finix.com").includes("sandbox");
  if (!value || !sandbox || !/^\d+$/.test(value)) return NOTICE_DAYS;
  return Math.min(Number(value), NOTICE_DAYS);
}

/** A future date starts at midnight Central (06:00 UTC); no date, or today, starts now. */
export function effectiveAtFor(date: string | null | undefined, now: Date): Date {
  if (!date) return now;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new PricingError("Enter the start date as YYYY-MM-DD.");
  const at = new Date(`${date}T06:00:00Z`);
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== date) throw new PricingError("That start date does not exist.");
  if (date < now.toISOString().slice(0, 10)) throw new PricingError("The start date cannot be in the past.");
  return at > now ? at : now;
}

export function earliestIncreaseDate(now: Date): string {
  const days = noticeDays();
  return new Date(now.getTime() + (days ? days + 1 : 0) * DAY_MS).toISOString().slice(0, 10);
}

export async function saveMerchantPricing(input: {
  churchId: string;
  rates: FeeRates;
  effectiveDate?: string | null;
  note?: string | null;
  baseFeeProfileId?: string | null;
  actor: { userId: string; email?: string | null };
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const current = await getFeeRates(input.churchId, now);
  // The large-gift bank fee override is not on the standard rates form: a save keeps what staff last set for it.
  const stored = await getStoredRates(input.churchId, now);
  const rates: FeeRates = { ...input.rates };
  for (const key of ["achLargeGiftFeeCents", "achLargeGiftThresholdCents"] as const) {
    if (rates[key] === undefined && stored?.[key] !== undefined) rates[key] = stored[key];
  }
  const scheduled = await prisma.merchantPricing.count({ where: { churchId: input.churchId, cancelledAt: null, effectiveAt: { gt: now } } });
  if (!scheduled && RATE_FIELDS.every((f) => current[f.key] === rates[f.key]) && (rates.achLargeGiftFeeCents ?? current.achLargeGiftFeeCents ?? 0) === (current.achLargeGiftFeeCents ?? 0) && (rates.achLargeGiftThresholdCents ?? current.achLargeGiftThresholdCents ?? 0) === (current.achLargeGiftThresholdCents ?? 0)) throw new PricingError("Nothing changed.");
  const effectiveAt = effectiveAtFor(input.effectiveDate, now);
  const days = noticeDays();
  const largeGiftRaised = (rates.achLargeGiftFeeCents ?? 0) > (current.achLargeGiftFeeCents ?? 0);
  if ((raisedRates(current, rates).length || largeGiftRaised) && effectiveAt.getTime() < now.getTime() + days * DAY_MS) {
    throw new PricingError(`A higher fee needs ${days} days' notice. Choose a start date of ${earliestIncreaseDate(now)} or later.`);
  }
  const [, row] = await prisma.$transaction([
    // A new save replaces whatever was still waiting to start.
    prisma.merchantPricing.updateMany({ where: { churchId: input.churchId, cancelledAt: null, effectiveAt: { gt: now } }, data: { cancelledAt: now } }),
    prisma.merchantPricing.create({
      data: {
        churchId: input.churchId,
        ratesJson: rates,
        effectiveAt,
        note: input.note?.trim().slice(0, 500) || null,
        finixBaseFeeProfileId: input.baseFeeProfileId || null,
        createdByUserId: input.actor.userId,
        createdByEmail: input.actor.email ?? null,
        createdAt: now,
      },
    }),
  ]);
  return row;
}

export async function cancelScheduledPricing(churchId: string, now: Date = new Date()) {
  const result = await prisma.merchantPricing.updateMany({ where: { churchId, cancelledAt: null, effectiveAt: { gt: now } }, data: { cancelledAt: now } });
  return result.count;
}

export type FinixSyncOutcome = "applied" | "not_needed" | "failed";

/**
 * Brings Finix in line with the rates now in force, if the recurring price in
 * them differs from what Finix was last given. Run right after a save and by
 * the daily job for scheduled changes. It never raises what Finix charges
 * unless the change was saved with the full notice period.
 */
export async function syncRecurringPriceToFinix(churchId: string, now: Date = new Date()): Promise<{ outcome: FinixSyncOutcome; error?: string }> {
  const row = await prisma.merchantPricing.findFirst({
    where: { churchId, cancelledAt: null, effectiveAt: { lte: now } },
    orderBy: [{ effectiveAt: "desc" }, { createdAt: "desc" }],
  });
  if (!row || row.finixAppliedAt) return { outcome: "not_needed" };
  try {
    const parsed = parseFeeRates(row.ratesJson);
    if ("error" in parsed) throw new Error(parsed.error);
    const lastApplied = await prisma.merchantPricing.findFirst({ where: { churchId, finixAppliedAt: { not: null } }, orderBy: { finixAppliedAt: "desc" } });
    const last = lastApplied ? parseFeeRates(lastApplied.ratesJson) : { rates: DEFAULT_RATES };
    if ("error" in last) throw new Error(last.error);
    if (JSON.stringify(subscriptionRates(last.rates)) === JSON.stringify(subscriptionRates(parsed.rates))) return { outcome: "not_needed" };

    const church = await prisma.church.findUnique({ where: { id: churchId }, select: { finixMerchantId: true } });
    if (!church?.finixMerchantId) throw new Error("This organization has no Finix merchant yet.");
    const plan = await planRecurringFeeProfile({ finixMerchantId: church.finixMerchantId, rates: parsed.rates, baseFeeProfileId: row.finixBaseFeeProfileId });
    let feeProfileId = plan.sourceFeeProfileId;
    if (!plan.upToDate) {
      const hadNotice = row.effectiveAt.getTime() - row.createdAt.getTime() >= noticeDays() * DAY_MS;
      if (plan.raises && !hadNotice) {
        throw new Error("This would raise what Finix charges for recurring payments today. Use “Update Finix” below and confirm the organization had notice.");
      }
      ({ feeProfileId } = await applyRecurringFeeProfile(plan));
    }
    await prisma.merchantPricing.update({ where: { id: row.id }, data: { finixFeeProfileId: feeProfileId, finixAppliedAt: now, finixError: null } });
    return { outcome: "applied" };
  } catch (err) {
    const error = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    console.error(`Recurring price for ${churchId} was not applied in Finix:`, error);
    await prisma.merchantPricing.update({ where: { id: row.id }, data: { finixError: error } });
    return { outcome: "failed", error };
  }
}

export async function syncDueRecurringPrices(now: Date = new Date()) {
  const waiting = await prisma.merchantPricing.findMany({
    where: { cancelledAt: null, finixAppliedAt: null, effectiveAt: { lte: now } },
    select: { churchId: true },
    distinct: ["churchId"],
  });
  const counts: Record<FinixSyncOutcome | "checked", number> = { checked: waiting.length, applied: 0, not_needed: 0, failed: 0 };
  for (const { churchId } of waiting) counts[(await syncRecurringPriceToFinix(churchId, now)).outcome]++;
  return counts;
}

/** What "Update Finix" would do for the rates in force now. Reads only. */
export async function previewFinixUpdate(churchId: string, baseFeeProfileId?: string | null, now: Date = new Date()) {
  const church = await prisma.church.findUnique({ where: { id: churchId }, select: { finixMerchantId: true } });
  if (!church?.finixMerchantId) throw new PricingError("This organization has no Finix merchant yet.");
  return planRecurringFeeProfile({ finixMerchantId: church.finixMerchantId, rates: await getFeeRates(churchId, now), baseFeeProfileId });
}

/** The staff-confirmed Finix update, including for an organization still on its original Finix price. */
export async function updateFinixNow(input: { churchId: string; baseFeeProfileId?: string | null; noticeGiven: boolean; expected: unknown; now?: Date }) {
  const now = input.now ?? new Date();
  const plan = await previewFinixUpdate(input.churchId, input.baseFeeProfileId, now);
  // Only what the person saw and confirmed is applied.
  if (JSON.stringify(plan.changes) !== JSON.stringify(input.expected)) throw new PricingError("The rates changed since you checked. Check again.");
  if (plan.upToDate) throw new PricingError("Finix already charges this.");
  if (plan.raises && noticeDays() && !input.noticeGiven) throw new PricingError(`This raises what Finix charges. Confirm the organization had ${noticeDays()} days' notice.`);
  const { feeProfileId } = await applyRecurringFeeProfile(plan);
  const row = await prisma.merchantPricing.findFirst({
    where: { churchId: input.churchId, cancelledAt: null, effectiveAt: { lte: now } },
    orderBy: [{ effectiveAt: "desc" }, { createdAt: "desc" }],
    select: { id: true },
  });
  if (row) await prisma.merchantPricing.update({ where: { id: row.id }, data: { finixFeeProfileId: feeProfileId, finixAppliedAt: now, finixError: null } });
  return { feeProfileId, changes: plan.changes };
}
