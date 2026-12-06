import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { finixClient } from "@/lib/finix/client";
import { syncFeesForTransfer } from "@/lib/finix/sync/syncFees";
import { calculateWgcFeeAmounts } from "@/lib/giving/feeCalculator";
import { HIGHEST_RATES, MAX_FIXED_CENTS } from "@/lib/giving/feeRates";
import { isBankInstrumentType } from "@/lib/finix/instrumentType";

/**
 * When a donor covers the fee on a monthly card gift, WGC's fee is the whole
 * amount they added. Finix takes only the merchant's subscription rate, so the
 * rest is collected as a Finix custom fee on the merchant: what the donor added
 * minus what Finix actually billed. The organization then nets the donation.
 *
 * Finix posts the subscription fee many hours after the charge (14-17 hours on
 * live), so this runs from a daily job on charges at least a day old, and takes
 * nothing until that fee line exists.
 *
 * Finix documents no idempotency key for POST /fees, so each charge is claimed
 * in the database first (unique finixTransferId) and the fee is attempted at
 * most once. A failed or unclear attempt is left as NEEDS_REVIEW and is never
 * retried: collecting too little is acceptable, collecting twice is not.
 *
 * Off unless FINIX_RECURRING_COVERED_FEE_SINCE holds a date; charges made
 * before that date are never touched.
 */
const MIN_AGE_HOURS = 24;
const MAX_AGE_DAYS = 30;
const PAGE_SIZE = 500;
const BANK_TYPES = ["BANK_ACCOUNT"];
const RUN_BUDGET_MS = 240_000;

export function recurringCoveredFeeCents(input: { chargedCents: number; donationCents: number; billedSubscriptionFeeCents: number; bank?: boolean }): number {
  const { chargedCents, donationCents, billedSubscriptionFeeCents, bank } = input;
  const coveredCents = chargedCents - donationCents;
  if (donationCents <= 0 || coveredCents <= 0 || billedSubscriptionFeeCents <= 0) return 0;
  // No organization's rates can charge a donor more than this, so a larger
  // charge means the stored donation does not belong to it (e.g. the amount was
  // changed). Deliberately not today's rates: older gifts keep older prices.
  const highestCharge = calculateWgcFeeAmounts({ donationAmountCents: donationCents, donorCoversFee: true, paymentMethod: bank ? "ACH" : "CARD", isRecurring: true, rates: HIGHEST_RATES }).amountToChargeCents;
  if (chargedCents > highestCharge + 1) return 0;
  return Math.max(0, Math.round(coveredCents - billedSubscriptionFeeCents));
}

export type CoveredFeeOutcome = "collected" | "needs_review" | "waiting_for_finix_fee" | "skipped";

type ChargePayment = {
  id: string;
  churchId: string | null;
  finixTransferId: string | null;
  amountCents: number | null;
  donationAmountCents: number | null;
  paymentMethodType: string | null;
};

async function collectForCharge(payment: ChargePayment): Promise<CoveredFeeOutcome> {
  const finixTransferId = payment.finixTransferId;
  if (!finixTransferId || !payment.churchId) return "skipped";

  // A bank gift only has something to collect when the donor was charged more than any ordinary bank fee
  // (the large-gift fee). This leaves every other bank gift untouched, with no call to Finix.
  const bank = isBankInstrumentType(payment.paymentMethodType);
  if (bank && (payment.amountCents ?? 0) - (payment.donationAmountCents ?? 0) <= MAX_FIXED_CENTS) return "skipped";

  // Nothing is taken from a gift that has since been refunded, returned or disputed.
  if (await prisma.finixRefundOrReversal.findFirst({ where: { finixOriginalTransferId: finixTransferId }, select: { id: true } })) return "skipped";
  if (await prisma.finixDispute.findFirst({ where: { finixTransferId }, select: { id: true } })) return "skipped";

  const transfer = await prisma.finixTransfer.findUnique({ where: { finixTransferId }, select: { finixMerchantId: true } });
  if (!transfer?.finixMerchantId) return "skipped";

  await syncFeesForTransfer(finixTransferId, payment.churchId);
  const billed = await prisma.finixFee.findMany({
    where: { linkedToId: finixTransferId, feeType: { startsWith: "SUBSCRIPTION_" } },
    select: { amountCents: true },
  });
  const billedCents = billed.reduce((sum, fee) => sum + (fee.amountCents ?? 0), 0);
  if (billedCents <= 0) return "waiting_for_finix_fee";

  const amountCents = recurringCoveredFeeCents({
    chargedCents: payment.amountCents ?? 0,
    donationCents: payment.donationAmountCents ?? 0,
    billedSubscriptionFeeCents: billedCents,
    bank,
  });
  if (amountCents < 1) return "skipped";

  try {
    await prisma.recurringCoveredFee.create({
      data: { finixTransferId, finixMerchantId: transfer.finixMerchantId, churchId: payment.churchId, paymentId: payment.id, amountCents, status: "CLAIMED" },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return "skipped";
    throw err;
  }

  try {
    const fee = await finixClient.createCustomFee({
      merchant: transfer.finixMerchantId,
      amountCents,
      displayName: "Donor-covered recurring fee",
      tags: { wgc_transfer_id: finixTransferId, wgc_payment_id: payment.id },
    });
    await prisma.recurringCoveredFee.update({ where: { finixTransferId }, data: { status: "CREATED", finixFeeId: fee.id } });
    return "collected";
  } catch (err) {
    console.error(`Recurring covered fee for ${finixTransferId} needs review:`, err);
    await prisma.recurringCoveredFee.update({
      where: { finixTransferId },
      data: { status: "NEEDS_REVIEW", error: String(err instanceof Error ? err.message : err).slice(0, 500) },
    });
    return "needs_review";
  }
}

export async function collectDueRecurringCoveredFees(now: Date = new Date()) {
  const counts = { checked: 0, collected: 0, needs_review: 0, waiting_for_finix_fee: 0, skipped: 0, failed: 0 };
  const since = new Date(process.env.FINIX_RECURRING_COVERED_FEE_SINCE || "");
  if (Number.isNaN(since.getTime())) return counts;

  const oldest = new Date(now.getTime() - MAX_AGE_DAYS * 24 * 60 * 60 * 1000);
  // Page through every eligible charge: those already handled must not fill the batch and hide newer ones.
  const deadline = Date.now() + RUN_BUDGET_MS;
  let cursor: string | undefined;
  while (Date.now() < deadline) {
    const payments = await prisma.payment.findMany({
      where: {
        status: "SUCCEEDED",
        finixSubscriptionId: { not: null },
        finixTransferId: { not: null },
        donorCoversFee: true,
        // Card gifts, and bank gifts too: a bank gift of $100 or more pays the large-gift fee, of which Finix bills only its own part.
        paymentMethodType: { in: ["PAYMENT_CARD", ...BANK_TYPES] },
        createdAt: { gte: since > oldest ? since : oldest, lte: new Date(now.getTime() - MIN_AGE_HOURS * 60 * 60 * 1000) },
      },
      select: { id: true, churchId: true, finixTransferId: true, amountCents: true, donationAmountCents: true, paymentMethodType: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: PAGE_SIZE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const claimed = await prisma.recurringCoveredFee.findMany({
      where: { finixTransferId: { in: payments.map((p) => p.finixTransferId as string) } },
      select: { finixTransferId: true },
    });
    const done = new Set(claimed.map((row) => row.finixTransferId));

    for (const payment of payments) {
      if (done.has(payment.finixTransferId as string)) continue;
      if (Date.now() >= deadline) break;
      counts.checked++;
      try {
        counts[await collectForCharge(payment)]++;
      } catch (err) {
        counts.failed++;
        console.error("Recurring covered fee collection failed for payment", payment.id, err);
      }
    }
    if (payments.length < PAGE_SIZE) break;
    cursor = payments[payments.length - 1].id;
  }
  return counts;
}
