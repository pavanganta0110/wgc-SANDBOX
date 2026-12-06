/**
 * The rates one organization is charged. Every organization is on
 * DEFAULT_RATES unless WGC staff set its own (MerchantPricing). Pure, so the
 * giving forms and the server price a gift from the same numbers.
 */
export const RATE_FIELDS = [
  { key: "orgCardBps", label: "Card, organization pays (%)", kind: "percent", group: "One-time" },
  { key: "orgMastercardBps", label: "Mastercard, organization pays (%)", kind: "percent", group: "One-time" },
  { key: "orgAmexBps", label: "Amex, organization pays (%)", kind: "percent", group: "One-time" },
  { key: "orgCardFixedCents", label: "Card fixed fee, organization pays (¢)", kind: "cents", group: "One-time" },
  { key: "orgAchFixedCents", label: "Bank fee, organization pays (¢)", kind: "cents", group: "One-time" },
  { key: "coveredCardBps", label: "Card, donor covers (%)", kind: "percent", group: "One-time" },
  { key: "coveredMastercardBps", label: "Mastercard, donor covers (%)", kind: "percent", group: "One-time" },
  { key: "coveredAmexBps", label: "Amex, donor covers (%)", kind: "percent", group: "One-time" },
  { key: "coveredAchFixedCents", label: "Bank fee, donor covers (¢)", kind: "cents", group: "One-time" },
  { key: "recurringCardBps", label: "Card, organization pays (%)", kind: "percent", group: "Monthly and other recurring" },
  { key: "recurringCardFixedCents", label: "Card fixed fee, organization pays (¢)", kind: "cents", group: "Monthly and other recurring" },
  { key: "recurringAchFixedCents", label: "Bank fee (¢)", kind: "cents", group: "Monthly and other recurring" },
  { key: "recurringCoveredBps", label: "Card, donor covers (%)", kind: "percent", group: "Monthly and other recurring" },
] as const;

export type RateKey = (typeof RATE_FIELDS)[number]["key"];
/**
 * Large-gift bank fee (see achLargeGiftFee.ts). Optional, and all zero/absent for an organization that does not
 * have it. Set by the server from the organization's approval date (or WGC staff's override), never typed in by a donor.
 */
export type AchLargeGiftRates = {
  /** Flat bank fee when a donor covers a gift of at least the threshold. 0 or absent = off. */
  achLargeGiftFeeCents?: number;
  /** The gift size (cents) from which that fee applies. 0 or absent = off. */
  achLargeGiftThresholdCents?: number;
  /** 1 = also applies to recurring bank gifts (only once recurring covered fees are being collected). */
  achLargeGiftRecurring?: number;
};
export type FeeRates = Record<RateKey, number> & AchLargeGiftRates;

export const DEFAULT_RATES: FeeRates = {
  orgCardBps: 230,
  orgMastercardBps: 230,
  orgAmexBps: 350,
  orgCardFixedCents: 25,
  orgAchFixedCents: 25,
  coveredCardBps: 300,
  coveredMastercardBps: 350,
  coveredAmexBps: 350,
  coveredAchFixedCents: 25,
  recurringCardBps: 240,
  recurringCardFixedCents: 25,
  recurringAchFixedCents: 25,
  recurringCoveredBps: 300,
};

// Upper limits on what can be entered, so a typing slip (24% for 2.4%) is refused.
export const MAX_BASIS_POINTS = 500;
export const MAX_FIXED_CENTS = 100;
export const MAX_LARGE_GIFT_FEE_CENTS = 1000;
export const MAX_LARGE_GIFT_THRESHOLD_CENTS = 100_000_000;

export const HIGHEST_RATES = {
  ...(Object.fromEntries(RATE_FIELDS.map((f) => [f.key, f.kind === "percent" ? MAX_BASIS_POINTS : MAX_FIXED_CENTS])) as Record<RateKey, number>),
  // The most any organization's rates can charge a covering donor on a bank gift of any size.
  achLargeGiftFeeCents: MAX_LARGE_GIFT_FEE_CENTS,
  achLargeGiftThresholdCents: 1,
  achLargeGiftRecurring: 1,
} as FeeRates;

/** The flat bank fee a donor-covered gift of this size pays under the large-gift rule, or null when the rule does not apply. */
export function achLargeGiftFeeFor(rates: FeeRates, donationCents: number, isRecurring: boolean): number | null {
  const fee = rates.achLargeGiftFeeCents ?? 0;
  const threshold = rates.achLargeGiftThresholdCents ?? 0;
  if (fee <= 0 || threshold <= 0 || donationCents < threshold) return null;
  if (isRecurring && rates.achLargeGiftRecurring !== 1) return null;
  return fee;
}

export function parseFeeRates(value: unknown): { rates: FeeRates } | { error: string } {
  if (!value || typeof value !== "object") return { error: "Rates are missing" };
  const rates = {} as FeeRates;
  for (const field of RATE_FIELDS) {
    const n = (value as Record<string, unknown>)[field.key];
    const max = field.kind === "percent" ? MAX_BASIS_POINTS : MAX_FIXED_CENTS;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > max) {
      return { error: `${field.group}: ${field.label} must be between 0 and ${field.kind === "percent" ? `${max / 100}%` : `${max}¢`}` };
    }
    rates[field.key] = n;
  }
  // Optional per-organization override of the large-gift bank fee; absent keys are not part of the stored rates.
  const extra = value as Record<string, unknown>;
  for (const [key, max] of [["achLargeGiftFeeCents", MAX_LARGE_GIFT_FEE_CENTS], ["achLargeGiftThresholdCents", MAX_LARGE_GIFT_THRESHOLD_CENTS]] as const) {
    const n = extra[key];
    if (n === undefined || n === null) continue;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > max) return { error: `${key} must be a whole number of cents between 0 and ${max}` };
    rates[key] = n;
  }
  return { rates };
}

export function raisedRates(from: FeeRates, to: FeeRates): RateKey[] {
  return RATE_FIELDS.map((f) => f.key).filter((key) => to[key] > from[key]);
}

// One-time gifts where the organization pays are normally priced by a shared
// Finix fee profile; any difference here means the app has to send the fee itself.
const SHARED_PROFILE_KEYS: RateKey[] = ["orgCardBps", "orgMastercardBps", "orgAmexBps", "orgCardFixedCents", "orgAchFixedCents"];

export function hasOwnOrganizationPaidRates(rates: FeeRates): boolean {
  return SHARED_PROFILE_KEYS.some((key) => rates[key] !== DEFAULT_RATES[key]);
}

/**
 * The rates a donor-facing page may see: what a donor adds when covering the fee. The organization's own
 * one-time rates are its business, so public pages get the defaults in their place.
 */
export function donorFacingRates(rates: FeeRates): FeeRates {
  return {
    ...rates,
    orgCardBps: DEFAULT_RATES.orgCardBps,
    orgMastercardBps: DEFAULT_RATES.orgMastercardBps,
    orgAmexBps: DEFAULT_RATES.orgAmexBps,
    orgCardFixedCents: DEFAULT_RATES.orgCardFixedCents,
    orgAchFixedCents: DEFAULT_RATES.orgAchFixedCents,
  };
}
