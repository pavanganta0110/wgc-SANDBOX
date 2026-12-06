/**
 * The large-gift bank (ACH) fee. When a donor covers the fee on a bank gift of
 * $100.00 or more, the flat bank fee is $3.00 instead of 25 cents (it replaces
 * the 25 cents; it is not added to it). When the organization absorbs the fee
 * it stays 25 cents. Card fees are not affected.
 *
 * It applies only to organizations WGC approved from the cutoff onward. That is
 * recorded once, when the organization is created on approval
 * (Church.achLargeGiftFeeFrom); every earlier organization has no value there
 * and keeps 25 cents. Nothing here looks at createdAt.
 */
export const ACH_LARGE_GIFT_FEE_CENTS = 300;
export const ACH_LARGE_GIFT_THRESHOLD_CENTS = 10000;

/** Midnight Central on 2026-12-06 (06:00 UTC): organizations approved at or after this get the rule. */
export const ACH_LARGE_GIFT_FEE_APPROVED_FROM = new Date("2026-12-06T06:00:00Z");

/** The value to store on a new organization: its approval time if on or after the cutoff, else null. */
export function achLargeGiftFeeFromApproval(approvedAt: Date): Date | null {
  return approvedAt.getTime() >= ACH_LARGE_GIFT_FEE_APPROVED_FROM.getTime() ? approvedAt : null;
}
