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
export type FeeRates = Record<RateKey, number>;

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

export const HIGHEST_RATES = Object.fromEntries(
  RATE_FIELDS.map((f) => [f.key, f.kind === "percent" ? MAX_BASIS_POINTS : MAX_FIXED_CENTS])
) as FeeRates;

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
