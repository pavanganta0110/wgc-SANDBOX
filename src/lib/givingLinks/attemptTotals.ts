import { prisma } from "@/lib/prisma";
import type { loadGivingLinkAttempts } from "./attempts";

/**
 * The GivingLink counters, recomputed over a subset of its attempts (one person's), following how the
 * webhook maintains them: collected counts every succeeded charge, and refunds and ACH returns are
 * tracked separately rather than subtracted from it.
 */
export async function attemptTotals(churchId: string, attempts: Awaited<ReturnType<typeof loadGivingLinkAttempts>>) {
  const succeeded = attempts.filter(({ transfer, payment }) => (transfer?.state || payment.status || "").toUpperCase() === "SUCCEEDED");
  const transferIds = attempts.map(({ payment }) => payment.finixTransferId).filter((id): id is string => Boolean(id));
  const [refunds, bankReturns] = transferIds.length
    ? await Promise.all([
        prisma.finixRefundOrReversal.findMany({ where: { churchId, finixOriginalTransferId: { in: transferIds }, state: "SUCCEEDED" }, select: { amountCents: true } }),
        prisma.bankReturn.findMany({ where: { churchId, originalTransferId: { in: transferIds } }, select: { amountCents: true } }),
      ])
    : [[], []];
  const sum = (rows: { amountCents: number | null }[]) => rows.reduce((total, r) => total + (r.amountCents ?? 0), 0);
  return {
    totalAttempts: attempts.length,
    successfulDonations: succeeded.length,
    totalCollectedCents: sum(succeeded.map(({ transfer, payment }) => ({ amountCents: transfer?.amountCents ?? payment.amountCents }))),
    refundedCents: sum(refunds),
    returnedCents: sum(bankReturns),
  };
}
