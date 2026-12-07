import { prisma } from "@/lib/prisma";

/**
 * Links a retry (from the payment-failed email) to the payment that failed. Kept as a tag on the new Finix transfer,
 * so no schema change is needed. Reporting only: it never affects whether or what anyone is charged.
 */
export const RETRY_TAG = "retry_of_payment_id";

/** The id comes from the browser, so it counts only if it is this donor's own failed payment on this giving page. */
export async function resolveRetryOf(retryOf: unknown, scope: { churchId: string; givingLinkId: string; donorId: string }): Promise<string | null> {
  if (typeof retryOf !== "string" || !retryOf) return null;
  try {
    const failed = await prisma.payment.findFirst({ where: { id: retryOf, ...scope, status: "FAILED" }, select: { id: true } });
    return failed?.id ?? null;
  } catch (err) {
    console.error("Failed to check the payment being retried:", err);
    return null;
  }
}

export type RelatedPayment = { transferId: string; amountCents: number | null; state: string | null; createdAt: Date | null };

const FIELDS = { finixTransferId: true, amountCents: true, state: true, createdAtFinix: true } as const;
type Row = { finixTransferId: string; amountCents: number | null; state: string | null; createdAtFinix: Date | null };
const toRelated = (r: Row): RelatedPayment => ({ transferId: r.finixTransferId, amountCents: r.amountCents, state: r.state, createdAt: r.createdAtFinix });

/** For a payment's detail screen: the failed payment it retried, and any retries made of it. */
export async function loadRetryHistory(
  churchId: string,
  payment: { id: string; status: string } | null,
  tags: unknown
): Promise<{ retryOf: RelatedPayment | null; retries: RelatedPayment[] }> {
  const originalId = tags && typeof tags === "object" ? (tags as Record<string, unknown>)[RETRY_TAG] : null;

  let retryOf: RelatedPayment | null = null;
  if (typeof originalId === "string") {
    const original = await prisma.payment.findFirst({ where: { id: originalId, churchId }, select: { finixTransferId: true } });
    const transfer = original?.finixTransferId
      ? await prisma.finixTransfer.findFirst({ where: { churchId, finixTransferId: original.finixTransferId }, select: FIELDS })
      : null;
    retryOf = transfer ? toRelated(transfer) : null;
  }

  const retries =
    payment && payment.status.toUpperCase() === "FAILED"
      ? await prisma.finixTransfer.findMany({
          where: { churchId, tagsJson: { path: [RETRY_TAG], equals: payment.id } },
          select: FIELDS,
          orderBy: { createdAtFinix: "asc" },
        })
      : [];

  return { retryOf, retries: retries.map(toRelated) };
}
