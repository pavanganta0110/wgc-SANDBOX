import { prisma } from "@/lib/prisma";
import { ACH_LARGE_GIFT_FEE_CENTS, ACH_LARGE_GIFT_THRESHOLD_CENTS } from "./achLargeGiftFee";
import { DEFAULT_RATES, FeeRates, parseFeeRates } from "./feeRates";

/** The rates WGC staff saved for the organization in force at `at`, as stored. Null when it has none. */
export async function getStoredRates(churchId: string, at: Date = new Date()): Promise<FeeRates | null> {
  const row = await prisma.merchantPricing.findFirst({
    where: { churchId, cancelledAt: null, effectiveAt: { lte: at } },
    orderBy: [{ effectiveAt: "desc" }, { createdAt: "desc" }],
    select: { ratesJson: true },
  });
  if (!row) return null;
  // A row that cannot be read must stop the charge, never quietly price it differently.
  const parsed = parseFeeRates(row.ratesJson);
  if ("error" in parsed) throw new Error(`Stored pricing for ${churchId} is invalid: ${parsed.error}`);
  return parsed.rates;
}

/** Recurring bank gifts use the large-gift fee only once the job that collects what Finix does not is running. */
function recurringCoveredFeeCollectionIsOn(now: Date): boolean {
  const since = new Date(process.env.FINIX_RECURRING_COVERED_FEE_SINCE || "");
  return !Number.isNaN(since.getTime()) && since.getTime() <= now.getTime();
}

/** The organization's rates in force at `at`. Server only. */
export async function getFeeRates(churchId: string, at: Date = new Date()): Promise<FeeRates> {
  const stored = await getStoredRates(churchId, at);
  const church = await prisma.church.findUnique({ where: { id: churchId }, select: { achLargeGiftFeeFrom: true } });
  // Staff's own value for the organization wins; otherwise it follows the organization's approval date.
  const eligible = Boolean(church?.achLargeGiftFeeFrom && church.achLargeGiftFeeFrom.getTime() <= at.getTime());
  const fee = stored?.achLargeGiftFeeCents ?? (eligible ? ACH_LARGE_GIFT_FEE_CENTS : 0);
  const threshold = stored?.achLargeGiftThresholdCents ?? (fee > 0 ? ACH_LARGE_GIFT_THRESHOLD_CENTS : 0);
  const base = stored ?? DEFAULT_RATES;
  if (fee <= 0) {
    const { achLargeGiftFeeCents: _f, achLargeGiftThresholdCents: _t, achLargeGiftRecurring: _r, ...plain } = base;
    return plain;
  }
  return {
    ...base,
    achLargeGiftFeeCents: fee,
    achLargeGiftThresholdCents: threshold,
    achLargeGiftRecurring: recurringCoveredFeeCollectionIsOn(at) ? 1 : 0,
  };
}
