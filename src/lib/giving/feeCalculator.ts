import { achLargeGiftFeeFor, DEFAULT_RATES, FeeRates } from "./feeRates";

export const WGC_PRICING = {
  donorCovered: {
    nonAmexCardBasisPoints: 300,
    mastercardBasisPoints: 350,
    amexCardBasisPoints: 350,
    // Apple Pay / Google Pay, donor-covers-fee rate — 3%, same as a
    // standard non-Amex card, not the Amex-equivalent rate.
    walletBasisPoints: 300,
    achFixedFeeCents: 25,
  },
  organizationPaid: {
    nonAmexCardBasisPoints: 230,
    amexCardBasisPoints: 350,
    cardFixedFeeCents: 25,
    achFixedFeeCents: 25,
  },
} as const;

export const FEE_CALCULATION_VERSION = "wgc_fee_matrix_v6";

export function normalizeCardBrand(brand: string | null | undefined): string {
  if (!brand) return "UNKNOWN";
  const b = brand.toUpperCase().trim().replace(/[\s_-]+/g, "_");
  if (b.includes("VISA")) return "VISA";
  if (b.includes("MASTERCARD") || b.includes("MASTER_CARD") || b === "MC") return "MASTERCARD";
  if (b.includes("AMEX") || b.includes("AMERICAN_EXPRESS") || b.includes("AMERICANEXPRESS")) return "AMERICAN_EXPRESS";
  if (b.includes("DISCOVER")) return "DISCOVER";
  return "UNKNOWN";
}

export type FeeCalculationInput = {
  donationAmountCents: number;
  paymentMethod: "CARD" | "ACH";
  cardBrand?: string | null;
  donorCoversFee: boolean;
  // Apple Pay / Google Pay: the underlying card's brand can never be known
  // before the donor authorizes a fixed dollar amount inside Apple/Google's
  // own native payment sheet — Finix only reports the real brand afterward,
  // once tokenized. Rather than branch on a brand that isn't known yet, the
  // donor-covered rate for any wallet payment always uses a flat wallet
  // rate (WGC_PRICING.donorCovered.walletBasisPoints), regardless of the
  // real underlying card. Org-paid wallet fees are unaffected — this only
  // changes what a donor who checks "I'll cover the fee" actually pays.
  isWallet?: boolean;
  // A Finix subscription payment. Finix prices it from the merchant's fee
  // profile (one rate for every card brand); anything more that a covering
  // donor adds is collected afterwards (recurringCoveredFee.ts).
  isRecurring?: boolean;
  // This organization's rates; DEFAULT_RATES when omitted.
  rates?: FeeRates | null;
};

export type FeeCalculationResult = {
  feePaidBy: "DONOR" | "ORGANIZATION";
  amountToChargeCents: number;
  expectedFeeCents: number;
  supplementalFeeCents: number;
  percentageBasisPoints: number;
  fixedFeeCents: number;
  normalizedCardBrand: string;
};

/**
 * Pure function. Safe for frontend previews and backend payload generation.
 */
export function calculateWgcFeeAmounts(input: FeeCalculationInput): FeeCalculationResult {
  const { donationAmountCents, donorCoversFee, paymentMethod, cardBrand, isWallet, isRecurring } = input;
  const rates = input.rates ?? DEFAULT_RATES;
  const isAch = paymentMethod === "ACH";
  const normalizedCardBrand = isAch ? "NONE" : normalizeCardBrand(cardBrand);
  const isAmex = normalizedCardBrand === "AMERICAN_EXPRESS";
  const isMastercard = normalizedCardBrand === "MASTERCARD";

  // The donor pays `charged - donation` on top, and all of it is the fee.
  const covered = (chargedCents: number, bps: number, fixedCents: number): FeeCalculationResult => ({
    feePaidBy: "DONOR",
    amountToChargeCents: chargedCents,
    expectedFeeCents: chargedCents - donationAmountCents,
    supplementalFeeCents: chargedCents - donationAmountCents,
    percentageBasisPoints: bps,
    fixedFeeCents: fixedCents,
    normalizedCardBrand,
  });
  const organizationPaid = (bps: number, fixedCents: number): FeeCalculationResult => ({
    feePaidBy: "ORGANIZATION",
    amountToChargeCents: donationAmountCents,
    expectedFeeCents: Math.round((donationAmountCents * bps) / 10000) + fixedCents,
    supplementalFeeCents: 0,
    percentageBasisPoints: bps,
    fixedFeeCents: fixedCents,
    normalizedCardBrand,
  });

  if (isAch) {
    const standard = isRecurring ? rates.recurringAchFixedCents : donorCoversFee ? rates.coveredAchFixedCents : rates.orgAchFixedCents;
    // Large-gift rule: only when the donor covers the fee, and it replaces (is not added to) the standard flat fee.
    // An organization that absorbs the fee never pays it.
    const fixed = (donorCoversFee ? achLargeGiftFeeFor(rates, donationAmountCents, Boolean(isRecurring)) : null) ?? standard;
    return donorCoversFee ? covered(donationAmountCents + fixed, 0, fixed) : organizationPaid(0, fixed);
  }

  if (isRecurring) {
    const bps = rates.recurringCardBps;
    const fixed = rates.recurringCardFixedCents;
    if (!donorCoversFee) return organizationPaid(bps, fixed);
    // The donor adds the covered rate, but never less than it takes for
    // (charged - subscription fee) to land on the donation (small gifts).
    const grossedUp = Math.ceil(((donationAmountCents + fixed) * 10000) / (10000 - bps));
    const atCoveredRate = donationAmountCents + Math.round((donationAmountCents * rates.recurringCoveredBps) / 10000);
    return atCoveredRate >= grossedUp ? covered(atCoveredRate, rates.recurringCoveredBps, 0) : covered(grossedUp, bps, fixed);
  }

  if (donorCoversFee) {
    const bps = isWallet ? rates.coveredCardBps : isAmex ? rates.coveredAmexBps : isMastercard ? rates.coveredMastercardBps : rates.coveredCardBps;
    return covered(donationAmountCents + Math.round((donationAmountCents * bps) / 10000), bps, 0);
  }
  const bps = isAmex ? rates.orgAmexBps : isMastercard ? rates.orgMastercardBps : rates.orgCardBps;
  return organizationPaid(bps, rates.orgCardFixedCents);
}
