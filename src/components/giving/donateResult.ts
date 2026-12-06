import { classifyTransferState } from "@/lib/payments/transferOutcome";
import type { ResultState } from "@/components/giving/GivingLinkForm";

export interface DonateTransferResponse {
  state?: string | null;
  transferId?: string;
  totalCents: number;
  feeCoveredCents: number;
  donationAmountCents: number;
}

/**
 * Which result screen a /donate reply for a one-time gift leads to. `success: true` there only means a transfer was
 * created; its state says whether money moved. Used by both the card/bank and the wallet path.
 */
export function resultForDonateTransfer(data: DonateTransferResponse, declinedMessage: string): ResultState {
  const { transferId, totalCents } = data;
  switch (classifyTransferState(data.state)) {
    case "succeeded":
      return { step: "success", totalCents, feeCoveredCents: data.feeCoveredCents, donationAmountCents: data.donationAmountCents, transferId };
    case "pending":
      return { step: "pending", totalCents, transferId };
    case "declined":
      return { step: "failed", error: declinedMessage };
    case "unconfirmed":
      return { step: "confirming", totalCents, transferId };
  }
}

/** The server could not tell whether the money moved. Shown as "confirming", never as a failure that invites a retry. */
export function isUnconfirmedReply(data: { code?: string } | null | undefined): boolean {
  return data?.code === "PAYMENT_STATUS_UNCERTAIN";
}
