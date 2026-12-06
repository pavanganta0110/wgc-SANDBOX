import { isBankInstrumentType } from "@/lib/finix/instrumentType";
import { prisma } from "@/lib/prisma";
import { finixClient } from "@/lib/finix/client";
import { parseFinixDate } from "@/lib/finix/parseFinixDate";
import { formatPersonName } from "@/lib/formatPersonName";
import { calculateWgcFeeAmounts } from "@/lib/giving/feeCalculator";
import { getFeeRates } from "@/lib/giving/merchantRates";
import { isDefinitiveRefusal } from "@/lib/payments/chargeFailure";
import { ATTEMPT_KEY_TAG } from "@/lib/payments/chargeSnapshot";

const TERMS_VERSION = "2026-01-recurring-admin-update-v1";
const STALE_CLAIM_MS = 10 * 60 * 1000;

/** A failure whose message is safe, and important, to show to the staff member as it is. */
export class SubscriptionChangeError extends Error {}

/**
 * One replacement per schedule, ever: the unique idempotency key means a second tab or a second staff member cannot
 * cancel the same schedule and create a second replacement.
 */
async function claimReplacement(churchId: string, actorUserId: string, finixSubscriptionId: string, key: string) {
  const data = { churchId, finixSubscriptionId, actionType: "REPLACE", idempotencyKey: key, requestedByUserId: actorUserId, state: "PENDING" };
  try {
    await prisma.subscriptionAction.create({ data });
    return;
  } catch (err) {
    if ((err as { code?: string })?.code !== "P2002") throw err;
  }
  // The schedule is only recorded as cancelled before the replacement is requested, so an old claim on a schedule
  // that is still active never got that far and can be taken over.
  const reclaimed = await prisma.subscriptionAction.updateMany({
    where: { idempotencyKey: key, OR: [{ state: "FAILED" }, { state: "PENDING", createdAt: { lt: new Date(Date.now() - STALE_CLAIM_MS) } }] },
    data: { state: "PENDING", createdAt: new Date(), requestedByUserId: actorUserId },
  });
  if (reclaimed.count === 0) throw new SubscriptionChangeError("This schedule is already being changed or has been replaced. Refresh the page before trying again.");
}

/**
 * Finix's subscriptions API has no in-place update endpoint — confirmed in
 * src/lib/finix/client.ts, which only exposes create/get/cancel. "Update
 * Amount" and "Update Frequency" are therefore implemented as cancel the
 * old schedule + create a new one with the changed term, chained via
 * supersedesSubscriptionId/supersededBySubscriptionId so the UI can show
 * "replaced by"/"replaces" instead of two unrelated rows, and a fresh
 * SubscriptionConsent is recorded for the new terms (the old consent record
 * for the canceled subscription is never mutated or deleted).
 */
export async function recreateSubscriptionWithChange(params: {
  churchId: string;
  actorUserId: string;
  oldSubscription: { id: string; finixSubscriptionId: string; donorId: string | null; finixPaymentInstrumentId: string | null; givingLinkId: string | null; fundId: string | null; amountCents: number | null; billingInterval: string | null };
  newAmountCents?: number;
  newBillingInterval?: string;
}) {
  const { churchId, actorUserId, oldSubscription, newAmountCents, newBillingInterval } = params;

  if (!oldSubscription.donorId || !oldSubscription.finixPaymentInstrumentId) {
    throw new Error("This subscription is missing donor or payment method information");
  }

  const [donor, instrument, church, oldSubRecord] = await Promise.all([
    prisma.donor.findFirst({ where: { id: oldSubscription.donorId, churchId } }),
    prisma.finixPaymentInstrumentSnapshot.findFirst({ where: { finixPaymentInstrumentId: oldSubscription.finixPaymentInstrumentId, churchId } }),
    prisma.church.findUnique({ where: { id: churchId } }),
    prisma.finixSubscription.findUnique({ where: { id: oldSubscription.id } }),
  ]);
  if (!donor) throw new Error("Donor not found");
  if (!instrument?.finixIdentityId) throw new Error("Payment method not found");
  if (!church?.finixMerchantId) throw new Error("Organization is not fully onboarded");

  const donorCoversFee = oldSubRecord?.donorCoversFee ?? false;
  const baseAmountCents = newAmountCents ?? oldSubRecord?.donationAmountCents ?? oldSubscription.amountCents ?? 0;
  const billingInterval = newBillingInterval ?? oldSubscription.billingInterval ?? "MONTHLY";

  const feeRes = calculateWgcFeeAmounts({
    donationAmountCents: baseAmountCents,
    paymentMethod: isBankInstrumentType(instrument.paymentMethodType) ? "ACH" : "CARD",
    cardBrand: instrument.cardBrand || null,
    donorCoversFee,
    isRecurring: true,
    rates: await getFeeRates(churchId),
  });
  const finalAmountCents = donorCoversFee ? feeRes.amountToChargeCents : baseAmountCents;

  const claimKey = `replace:${oldSubscription.id}`;
  await claimReplacement(churchId, actorUserId, oldSubscription.finixSubscriptionId, claimKey);
  const closeClaim = async (state: string, failureReason?: string) => {
    try {
      await prisma.subscriptionAction.update({ where: { idempotencyKey: claimKey }, data: { state, failureReason: failureReason?.slice(0, 500) ?? null, completedAt: new Date() } });
    } catch (err) {
      console.error("Failed to update subscription replacement claim:", err);
    }
  };

  const current = await prisma.finixSubscription.findUnique({ where: { id: oldSubscription.id } });
  if (current?.canceledAt) {
    await closeClaim("COMPLETED");
    throw new SubscriptionChangeError("This schedule has already been cancelled or replaced. Refresh the page.");
  }

  // Cancel the old Finix subscription first — if this fails, nothing else
  // happens and the original schedule stays intact.
  try {
    await finixClient.cancelSubscription(oldSubscription.finixSubscriptionId);
  } catch (err) {
    const remote = await finixClient.getSubscription(oldSubscription.finixSubscriptionId).catch(() => null);
    if (String(remote?.state ?? "").toUpperCase() !== "CANCELED") {
      await closeClaim("FAILED", err instanceof Error ? err.message : "Cancel failed");
      throw err;
    }
  }
  // Recorded at once: whatever happens next, this schedule no longer charges and WGC must not show it as active.
  await prisma.finixSubscription.update({
    where: { id: oldSubscription.id },
    data: { canceledAt: new Date(), cancelReason: "Replaced by amount/frequency update", canceledByUserId: actorUserId, state: "CANCELED", lastSyncedAt: new Date() },
  });

  let finixSubscription;
  try {
    finixSubscription = await finixClient.createSubscription({
      amount: finalAmountCents,
      currency: "USD",
      billing_interval: billingInterval as any,
      linked_to: church.finixMerchantId,
      linked_type: "MERCHANT",
      buyer_details: { identity_id: instrument.finixIdentityId, instrument_id: instrument.finixPaymentInstrumentId },
      tags: { source: "wgc_admin_updated", churchId, donorId: oldSubscription.donorId, [ATTEMPT_KEY_TAG]: claimKey },
    });
    if (!finixSubscription?.id) throw new Error("Failed to create replacement subscription");
  } catch (err) {
    const refused = isDefinitiveRefusal(err);
    await closeClaim(refused ? "FAILED" : "UNKNOWN", err instanceof Error ? err.message : "Create failed");
    throw new SubscriptionChangeError(
      refused
        ? "The old schedule was cancelled, but the processor refused the new one. The donor is not being charged. Set up a new recurring gift for them."
        : "The old schedule was cancelled, but we could not confirm whether the new one was created. Contact support before setting up another, so the donor is not charged twice."
    );
  }

  const [canceledOld, newRecord] = await prisma.$transaction([
    prisma.finixSubscription.update({
      where: { id: oldSubscription.id },
      data: { supersededBySubscriptionId: finixSubscription.id, lastSyncedAt: new Date() },
    }),
    prisma.finixSubscription.create({
      data: {
        finixSubscriptionId: finixSubscription.id,
        churchId,
        donorId: oldSubscription.donorId,
        fundId: oldSubscription.fundId,
        givingLinkId: oldSubscription.givingLinkId,
        finixMerchantId: church.finixMerchantId,
        finixBuyerIdentityId: instrument.finixIdentityId,
        finixPaymentInstrumentId: instrument.finixPaymentInstrumentId,
        state: finixSubscription.state ?? "ACTIVE",
        amountCents: finalAmountCents,
        currency: "USD",
        billingInterval,
        collectionMethod: "BILL_AUTOMATICALLY",
        nextBillingDate: parseFinixDate(finixSubscription.next_billing_date),
        startedAt: new Date(),
        createdByUserId: actorUserId,
        consentSource: "ADMIN_CONFIRMED",
        supersedesSubscriptionId: oldSubscription.id,
        donationAmountCents: baseAmountCents,
        donorCoversFee,
        feeCalculationVersion: "v1",
        lastSyncedAt: new Date(),
      },
    }),
  ]);

  await closeClaim("COMPLETED");

  const donorName = donor.anonymousPreference ? "Anonymous Donor" : formatPersonName(donor.name);
  await prisma.subscriptionConsent.create({
    data: {
      churchId,
      donorId: oldSubscription.donorId,
      finixSubscriptionId: finixSubscription.id,
      consentSource: "ADMIN_CONFIRMED",
      confirmedByUserId: actorUserId,
      termsVersion: TERMS_VERSION,
      recurringTermsSnapshot: { amountCents: finalAmountCents, billingInterval, replacesFinixSubscriptionId: oldSubscription.finixSubscriptionId },
      donorNameSnapshot: donorName,
      donorEmailSnapshot: donor.email,
      amountCentsSnapshot: finalAmountCents,
      frequencySnapshot: billingInterval,
      startDateSnapshot: new Date(),
      paymentMethodLastFourSnapshot: instrument.cardLast4 || instrument.bankLast4 || null,
      organizationNameSnapshot: church.name,
    },
  });

  return { oldSubscriptionId: canceledOld.id, newSubscription: newRecord };
}
