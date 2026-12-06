import { prisma } from "@/lib/prisma";

/**
 * A refund or a bank return counts against its giving link once: the first caller to move its row to SUCCEEDED does the
 * counting, in the same transaction. Writers store any other state, and never move a settled row back to pending.
 */

const NOT_SUCCEEDED = [{ state: null }, { state: { not: "SUCCEEDED" } }];

export const isSucceededState = (state: string | null | undefined) => (state || "").toUpperCase() === "SUCCEEDED";

async function linkIdForTransfer(tx: { finixTransfer: typeof prisma.finixTransfer }, finixTransferId: string): Promise<string | null> {
  const original = await tx.finixTransfer.findUnique({ where: { finixTransferId }, select: { tagsJson: true } });
  return (original?.tagsJson as Record<string, string> | null)?.givingLinkId ?? null;
}

export async function applyReversalState(finixReversalId: string, state: string | null | undefined, originalTransferId: string | null, amountCents: number): Promise<{ first: boolean; givingLinkId: string | null }> {
  if (!isSucceededState(state)) {
    const pending = !state || state.toUpperCase() === "PENDING";
    await prisma.finixRefundOrReversal.updateMany({
      where: { finixReversalId, ...(pending ? { OR: NOT_SUCCEEDED } : {}) },
      data: { state: state ?? null },
    });
    return { first: false, givingLinkId: null };
  }
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.finixRefundOrReversal.updateMany({ where: { finixReversalId, OR: NOT_SUCCEEDED }, data: { state: "SUCCEEDED" } });
    if (count === 0 || !originalTransferId) return { first: false, givingLinkId: null };
    const givingLinkId = await linkIdForTransfer(tx, originalTransferId);
    if (givingLinkId) await tx.givingLink.updateMany({ where: { id: givingLinkId }, data: { refundedCents: { increment: amountCents } } });
    return { first: true, givingLinkId };
  });
}

export async function applyBankReturnState(bankReturnId: string, state: string | null | undefined, originalTransferId: string | null, amountCents: number): Promise<{ first: boolean; givingLinkId: string | null }> {
  if (!isSucceededState(state)) {
    const pending = !state || state.toUpperCase() === "PENDING";
    await prisma.bankReturn.updateMany({
      where: { bankReturnId, ...(pending ? { OR: NOT_SUCCEEDED } : {}) },
      data: { state: state ?? null },
    });
    return { first: false, givingLinkId: null };
  }
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.bankReturn.updateMany({ where: { bankReturnId, OR: NOT_SUCCEEDED }, data: { state: "SUCCEEDED" } });
    if (count === 0 || !originalTransferId) return { first: false, givingLinkId: null };
    const givingLinkId = await linkIdForTransfer(tx, originalTransferId);
    if (givingLinkId) await tx.givingLink.updateMany({ where: { id: givingLinkId }, data: { returnedCents: { increment: amountCents } } });
    return { first: true, givingLinkId };
  });
}
