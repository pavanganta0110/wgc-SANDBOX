/**
 * A receipt says money was received, so it is only offered for a payment that succeeded (the same rule
 * sendDonationReceipt enforces for emails). Client-safe (no imports) so the dashboard can use it too.
 */
export const NO_RECEIPT_MESSAGE = "A receipt is only available for a payment that succeeded.";

export function canIssueReceipt(status: string | null | undefined): boolean {
  const value = (status || "").toUpperCase();
  return value === "SUCCEEDED" || value === "PARTIALLY_REFUNDED";
}
