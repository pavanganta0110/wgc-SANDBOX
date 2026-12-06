import { isBankInstrumentType } from "@/lib/finix/instrumentType";
import type { FinixPaymentInstrumentSnapshot, FinixSubscription, Prisma } from "@prisma/client";
import { resolveRecurringPaymentAttribution } from "@/lib/auth/attributionSnapshot";
import { recurringPaymentId } from "@/lib/finix/transferSubscriptionId";
import { calculateWgcFeeAmounts } from "@/lib/giving/feeCalculator";
import type { getFeeRates } from "@/lib/giving/merchantRates";
import { renewalDesignationFromSubscription } from "@/lib/subscriptions/renewalDesignation";

/**
 * The Payment row for one recurring charge. Used by the webhook that normally records it and by the one-time backfill
 * of charges that were never recorded, so both write the same thing.
 */
export function recurringChargePaymentData(input: {
  churchId: string;
  subscription: FinixSubscription;
  instrument: Pick<FinixPaymentInstrumentSnapshot, "paymentMethodType" | "cardBrand" | "donorId"> | null;
  rates: Awaited<ReturnType<typeof getFeeRates>>;
  charge: {
    finixTransferId: string;
    amountCents: number | null | undefined;
    sourceInstrumentId: string | null | undefined;
    buyerIdentityId: string | null | undefined;
    isBank: boolean;
    cardBrand: string | null | undefined;
    state: string | null | undefined;
    chargedAt: Date;
  };
}): Prisma.PaymentUncheckedCreateInput {
  const { churchId, subscription: sub, instrument, rates, charge } = input;
  const bank = isBankInstrumentType(instrument?.paymentMethodType) || charge.isBank;
  const donationAmountCents = sub.donationAmountCents ?? charge.amountCents ?? 0;
  const donorCoversFee = sub.donorCoversFee ?? false;
  const feeRes = calculateWgcFeeAmounts({
    donationAmountCents,
    paymentMethod: bank ? "ACH" : "CARD",
    cardBrand: instrument?.cardBrand || charge.cardBrand || null,
    donorCoversFee,
    isRecurring: true,
    rates,
  });

  // A covered gift's fee is what this charge actually added: the subscription may have been set up at earlier rates.
  const addedCents = donorCoversFee && charge.amountCents != null ? Math.max(0, charge.amountCents - donationAmountCents) : null;
  const feeCoveredCents = addedCents ?? feeRes.supplementalFeeCents;

  return {
    id: recurringPaymentId(charge.finixTransferId),
    createdAt: charge.chargedAt,
    churchId,
    donorId: sub.donorId || instrument?.donorId || null,
    givingLinkId: sub.givingLinkId || null,
    // Team access: inherited from the subscription's own saved attribution — never re-read from the giving link, so
    // reassigning a link later does not change who this charge counts for.
    attributedUserId: resolveRecurringPaymentAttribution(sub),
    finixTransferId: charge.finixTransferId,
    finixBuyerIdentityId: sub.finixBuyerIdentityId || charge.buyerIdentityId || null,
    finixPaymentInstrumentId: charge.sourceInstrumentId || null,
    amountCents: charge.amountCents ?? donationAmountCents + (donorCoversFee ? feeCoveredCents : 0),
    donationAmountCents,
    feeCoveredCents,
    paymentMethodType: bank ? "BANK_ACCOUNT" : "PAYMENT_CARD",
    status: (charge.state || "PENDING").toUpperCase(),
    donorCoversFee,
    cardBrand: feeRes.normalizedCardBrand,
    percentageBps: feeRes.percentageBasisPoints,
    fixedFeeCents: feeRes.fixedFeeCents,
    feeCalculationVersion: "v1",
    merchantExpectedNetCents: donationAmountCents + feeCoveredCents - (addedCents ?? feeRes.expectedFeeCents),
    finixSubscriptionId: sub.finixSubscriptionId,
    // Student Giving: a monthly sponsor stays tied to the same student and term on every charge.
    studentId: sub.studentId ?? null,
    studentTermLabel: sub.studentTermLabel ?? null,
    studentGivenFor: sub.studentGivenFor ?? null,
    // Every renewal inherits the fund saved on the subscription, so renewals never fall to the general fund.
    ...renewalDesignationFromSubscription(sub),
  };
}
