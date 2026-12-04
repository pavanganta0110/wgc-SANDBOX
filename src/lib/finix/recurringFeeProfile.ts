import { finixClient } from "@/lib/finix/client";
import type { FeeRates } from "@/lib/giving/feeRates";

/**
 * Finix prices every recurring payment from the merchant's own fee profile
 * (its subscription_* rates). Fee profiles cannot be edited, so a new price is
 * a copy of EVERY setting on the source profile with only those four rates
 * changed, read back, and only then attached to the merchant.
 */
// Set by Finix itself, so never copied into a new profile.
const SERVER_FIELDS = new Set(["id", "created_at", "updated_at", "_links"]);
// One-time card rates on a profile. Finix's docs do not say whether the
// subscription rate replaces them or is charged on top of them.
const CARD_RATE_FIELDS = ["basis_points", "fixed_fee", "visa_basis_points", "visa_fixed_fee", "mastercard_basis_points", "mastercard_fixed_fee", "american_express_basis_points", "american_express_fixed_fee", "discover_basis_points", "discover_fixed_fee"];

export const FEE_PROFILE_ID = /^FP[A-Za-z0-9]{3,40}$/;

export type SubscriptionRateChange = { field: string; from: number | null; to: number };

export type RecurringFeeProfilePlan = {
  merchantProfileId: string;
  sourceFeeProfileId: string;
  ownFeeProfile: boolean;
  changes: SubscriptionRateChange[];
  /** The merchant's own profile already charges exactly this. */
  upToDate: boolean;
  /** Finix would charge more than it does today for at least one recurring rate. */
  raises: boolean;
  /** Why this profile must not be replaced from the app; null when it may. */
  blocked: string | null;
  payload: Record<string, unknown>;
};

export function subscriptionRates(rates: FeeRates): Record<string, number> {
  return {
    subscription_card_basis_points: rates.recurringCardBps,
    subscription_card_fixed_fee: rates.recurringCardFixedCents,
    subscription_ach_basis_points: 0,
    subscription_ach_fixed_fee: rates.recurringAchFixedCents,
  };
}

/** Reads from Finix only. */
export async function planRecurringFeeProfile(input: { finixMerchantId: string; rates: FeeRates; baseFeeProfileId?: string | null }): Promise<RecurringFeeProfilePlan> {
  const merchant = await finixClient.getMerchant(input.finixMerchantId);
  if (!merchant?.merchant_profile) throw new Error("This merchant has no merchant profile in Finix.");
  const merchantProfile = await finixClient.getMerchantProfile(merchant.merchant_profile);

  const own: string | null = merchantProfile?.fee_profile || null;
  const sourceId = own || input.baseFeeProfileId || null;
  if (!sourceId) {
    throw new Error("This merchant has no fee profile of its own. Enter the shared fee profile ID its recurring charges use.");
  }
  if (!FEE_PROFILE_ID.test(sourceId)) throw new Error("That is not a Finix fee profile ID.");
  const source: Record<string, any> = await finixClient.getFeeProfile(sourceId);

  const wanted = subscriptionRates(input.rates);
  const changes = Object.entries(wanted).map(([field, to]) => ({ field, from: typeof source[field] === "number" ? (source[field] as number) : null, to }));
  const payload: Record<string, unknown> = Object.fromEntries(
    Object.entries(source).filter(([key, value]) => !SERVER_FIELDS.has(key) && value !== null && value !== undefined)
  );
  payload.tags = { ...(source.tags || {}), wgc: "recurring-rate" };
  Object.assign(payload, wanted);

  const cardRates = CARD_RATE_FIELDS.filter((key) => Number(source[key]) > 0);
  return {
    merchantProfileId: merchantProfile.id,
    sourceFeeProfileId: sourceId,
    ownFeeProfile: Boolean(own),
    changes,
    upToDate: Boolean(own) && changes.every((c) => c.from === c.to),
    raises: changes.some((c) => c.to > (c.from ?? 0)),
    blocked: cardRates.length
      ? `Fee profile ${sourceId} also charges one-time card rates (${cardRates.map((k) => `${k}=${source[k]}`).join(", ")}). Finix may add them to the recurring rate, so confirm with Finix before replacing it.`
      : null,
    payload,
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Creates the new profile and attaches it. Changes what Finix charges from the next recurring payment. */
export async function applyRecurringFeeProfile(plan: RecurringFeeProfilePlan): Promise<{ feeProfileId: string }> {
  if (plan.blocked) throw new Error(plan.blocked);
  const created = await finixClient.createFeeProfile(plan.payload);
  if (!created?.id) throw new Error("Finix did not return a new fee profile.");
  // Read it back before attaching: a setting Finix dropped or changed must never reach the merchant.
  const saved = await finixClient.getFeeProfile(created.id);
  const different = Object.keys(plan.payload).filter((key) => key !== "tags" && !same(saved?.[key], plan.payload[key]));
  if (different.length) throw new Error(`Finix saved fee profile ${created.id} differently (${different.join(", ")}), so it was not attached.`);
  await finixClient.updateMerchantProfile(plan.merchantProfileId, { fee_profile: created.id });
  const after = await finixClient.getMerchantProfile(plan.merchantProfileId);
  if (after?.fee_profile !== created.id) throw new Error(`Created fee profile ${created.id}, but the merchant profile still shows ${after?.fee_profile ?? "none"}.`);
  return { feeProfileId: created.id };
}
