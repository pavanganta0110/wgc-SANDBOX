import type { Payment } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { shouldApplyTransferState } from "@/lib/finix/sync/paymentReconciliation";

/**
 * Moves a Payment to a new processor state exactly once. Several webhooks and a reconciliation can arrive together:
 * only the caller whose compare-and-set succeeds gets the earlier row back, and only it runs what follows (receipt,
 * events). The giving link totals move in the same transaction as the status.
 */
export async function claimPaymentState(finixTransferId: string, incoming: string | null | undefined, amountCents?: number | null): Promise<Payment | null> {
  const status = (incoming || "PENDING").toUpperCase();
  for (let attempt = 0; attempt < 3; attempt++) {
    const prior = await prisma.payment.findFirst({ where: { finixTransferId } });
    // A payment the bank returned stays returned, whatever arrives late.
    if (!prior || prior.status === status || prior.status === "RETURNED" || !shouldApplyTransferState(prior.status, incoming ?? null)) return null;
    const claimed = await prisma.$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({ where: { finixTransferId, status: prior.status }, data: { status } });
      if (count === 0) return false;
      if (status === "SUCCEEDED" && prior.givingLinkId) {
        await tx.givingLink.updateMany({
          where: { id: prior.givingLinkId },
          data: { successfulDonations: { increment: 1 }, totalCollectedCents: { increment: amountCents ?? prior.amountCents ?? 0 }, lastUsedAt: new Date() },
        });
      }
      return true;
    });
    if (claimed) return prior;
  }
  return null;
}
