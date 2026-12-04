import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { finixClient } from "@/lib/finix/client";

/**
 * When a donor covers the fee on a monthly card gift, they pay more than the
 * Finix subscription rate takes. This collects the difference for WGC as a
 * Finix custom fee on the merchant, so the organization nets the donation.
 *
 * Finix documents no idempotency key for POST /fees, so each charge is claimed
 * in the database first (unique finixTransferId) and the fee is attempted at
 * most once. A failed or unclear attempt is left as NEEDS_REVIEW and is never
 * retried: collecting too little is acceptable, collecting twice is not.
 *
 * Off unless FINIX_RECURRING_COVERED_FEE_SINCE holds a date; charges made
 * before that date are never touched, even if their webhooks are replayed.
 */

// The subscription card rate on the merchant's fee profile
// (scripts/finix-recurring-fee-profile.mjs).
const SUBSCRIPTION_CARD_BASIS_POINTS = 240;
const SUBSCRIPTION_CARD_FIXED_CENTS = 25;
// The highest donor-covered card rate. A larger gap between the charge and the
// donation means the stored amounts do not belong together.
const MAX_COVERED_BASIS_POINTS = 350;

export function recurringCoveredFeeCents(input: { chargedCents: number; donationCents: number; billedSubscriptionFeeCents: number }): number {
  const { chargedCents, donationCents, billedSubscriptionFeeCents } = input;
  const coveredCents = chargedCents - donationCents;
  if (donationCents <= 0 || coveredCents <= 0) return 0;
  if (coveredCents > Math.round((donationCents * MAX_COVERED_BASIS_POINTS) / 10000) + 1) return 0;
  // Finix may not have posted every fee line yet, so never assume it took less than the agreed rate.
  const agreedCents = Math.round((chargedCents * SUBSCRIPTION_CARD_BASIS_POINTS) / 10000) + SUBSCRIPTION_CARD_FIXED_CENTS;
  return Math.max(0, Math.round(coveredCents - Math.max(billedSubscriptionFeeCents, agreedCents)));
}

export async function collectRecurringCoveredFee(finixTransferId: string, finixMerchantId: string | null | undefined): Promise<void> {
  const since = new Date(process.env.FINIX_RECURRING_COVERED_FEE_SINCE || "");
  if (Number.isNaN(since.getTime()) || !finixMerchantId) return;

  const payment = await prisma.payment.findFirst({ where: { finixTransferId } });
  if (
    !payment ||
    !payment.churchId ||
    !payment.finixSubscriptionId ||
    !payment.donorCoversFee ||
    payment.status !== "SUCCEEDED" ||
    payment.paymentMethodType !== "PAYMENT_CARD" ||
    payment.createdAt < since
  ) {
    return;
  }

  const billed = await prisma.finixFee.findMany({
    where: { linkedToId: finixTransferId, feeSubtype: "PLATFORM_FEE", feeType: { startsWith: "SUBSCRIPTION_" } },
    select: { amountCents: true },
  });
  const amountCents = recurringCoveredFeeCents({
    chargedCents: payment.amountCents ?? 0,
    donationCents: payment.donationAmountCents ?? 0,
    billedSubscriptionFeeCents: billed.reduce((sum, fee) => sum + (fee.amountCents ?? 0), 0),
  });
  if (amountCents < 1) return;

  try {
    await prisma.recurringCoveredFee.create({
      data: { finixTransferId, finixMerchantId, churchId: payment.churchId, paymentId: payment.id, amountCents, status: "CLAIMED" },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return;
    throw err;
  }

  try {
    const fee = await finixClient.createCustomFee({
      merchant: finixMerchantId,
      amountCents,
      displayName: "Donor-covered recurring fee",
      tags: { wgc_transfer_id: finixTransferId, wgc_payment_id: payment.id },
    });
    await prisma.recurringCoveredFee.update({ where: { finixTransferId }, data: { status: "CREATED", finixFeeId: fee.id } });
  } catch (err) {
    console.error(`Recurring covered fee for ${finixTransferId} needs review:`, err);
    await prisma.recurringCoveredFee.update({
      where: { finixTransferId },
      data: { status: "NEEDS_REVIEW", error: String(err instanceof Error ? err.message : err).slice(0, 500) },
    });
  }
}
