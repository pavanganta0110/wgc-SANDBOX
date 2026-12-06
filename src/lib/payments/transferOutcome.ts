/**
 * What the state of a just-created (or re-read) Finix transfer lets us tell the person paying. Pure — safe to import
 * from client components.
 *
 * Only FAILED and CANCELED are a confirmed "no money moved". Anything we cannot read as a definite answer — Finix's
 * UNKNOWN, a missing state, a state added later — is "unconfirmed": the charge may still go through, so it must never
 * be shown as declined and must never offer to pay again.
 */
export type TransferOutcome = "succeeded" | "pending" | "declined" | "unconfirmed";

export function classifyTransferState(state: string | null | undefined): TransferOutcome {
  switch ((state || "").toUpperCase()) {
    case "SUCCEEDED":
      return "succeeded";
    case "PENDING":
      return "pending";
    case "FAILED":
    case "CANCELED":
      return "declined";
    default:
      return "unconfirmed";
  }
}

/** An earlier attempt in one of these states must be reported back as it is — never charged again. */
export const ATTEMPT_STATUSES_THAT_BLOCK_A_NEW_CHARGE = ["SUCCEEDED", "PENDING", "UNKNOWN", "PROCESSING"];

export function attemptBlocksNewCharge(status: string | null | undefined): boolean {
  return ATTEMPT_STATUSES_THAT_BLOCK_A_NEW_CHARGE.includes((status || "").toUpperCase());
}

/** Transfer states that can still change, so are worth re-reading from Finix. */
export const UNRESOLVED_TRANSFER_STATES = ["PENDING", "UNKNOWN"];

export function isUnresolvedTransferState(state: string | null | undefined): boolean {
  return UNRESOLVED_TRANSFER_STATES.includes((state || "").toUpperCase());
}

export const UNCONFIRMED_PAYMENT_HEADING = "We Are Confirming Your Payment";

export function unconfirmedPaymentMessage(organizationName: string): string {
  return `Please do not pay again. We have not received a final answer from the payment processor yet. If you have questions, contact ${organizationName} and quote the reference below.`;
}

/** An attempt with no answer yet: the person must be told it is being confirmed, not that it worked or failed. */
export function isAttemptUnresolved(status: string | null | undefined): boolean {
  const value = (status || "").toUpperCase();
  return value === "PROCESSING" || value === "UNKNOWN";
}
