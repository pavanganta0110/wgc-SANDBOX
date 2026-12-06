import type { Prisma, RefundRequest } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { finixClient } from "@/lib/finix/client";
import { redactFinixPayload } from "@/lib/finix/redact";
import { ATTEMPT_KEY_TAG } from "@/lib/payments/chargeSnapshot";
import { isDefinitiveRefusal } from "@/lib/payments/chargeFailure";
import { applyReversalState, isSucceededState } from "@/lib/payments/reversalState";
import { reconcileInvoicePaymentReversal } from "@/lib/invoices/invoiceReversal";
import { sweepBatch } from "@/lib/payments/sweepBatch";

/**
 * One refund at a time per charge. The request is written down before Finix is asked, so two people cannot refund the
 * same balance, and a refund whose answer was lost is looked up rather than sent again.
 */

const IN_FLIGHT = ["PROCESSING", "UNKNOWN"];
const LOOK_UP_AFTER_MS = 25_000;
const GIVE_UP_AFTER_MS = 60 * 60 * 1000;
const REPEAT_GUARD_MS = 60_000;

const keyFor = (request: { id: string }) => `refund-${request.id}`;

export type RefundOutcome =
  | { kind: "done"; reversal: any; amountCents: number }
  | { kind: "already_done"; reversalId: string | null; amountCents: number }
  | { kind: "blocked"; status: number; message: string }
  | { kind: "refused"; error: unknown }
  | { kind: "unconfirmed"; error: unknown };

export const REFUND_CONFIRMING_MESSAGE = "We’re confirming this refund with the payment processor. Please do not issue it again; check back in a few minutes.";

type TransferRef = { finixTransferId: string; finixMerchantId: string | null; currency: string | null };

async function saveReversal(churchId: string, transfer: TransferRef, source: string, amountCents: number, reversal: any) {
  await prisma.finixRefundOrReversal.upsert({
    where: { finixReversalId: reversal.id },
    create: {
      finixReversalId: reversal.id,
      churchId,
      finixOriginalTransferId: transfer.finixTransferId,
      finixMerchantId: transfer.finixMerchantId,
      amountCents: reversal.amount ?? amountCents,
      currency: reversal.currency ?? transfer.currency,
      state: isSucceededState(reversal.state) ? "PENDING" : reversal.state ?? "PENDING",
      type: reversal.type ?? "REVERSAL",
      subtype: reversal.subtype ?? null,
      source,
      rawJsonRedacted: redactFinixPayload(reversal),
      createdAtFinix: reversal.created_at ? new Date(reversal.created_at) : new Date(),
      lastSyncedAt: new Date(),
    },
    update: { rawJsonRedacted: redactFinixPayload(reversal), lastSyncedAt: new Date() },
  });
  await applyReversalState(reversal.id, reversal.state ?? "PENDING", transfer.finixTransferId, reversal.amount ?? amountCents);
  if (isSucceededState(reversal.state)) await reconcileInvoicePaymentReversal(transfer.finixTransferId, "REFUND");
}

/** Reads Finix to settle a request that never got an answer. Never creates a reversal. */
export async function recoverRefund(request: RefundRequest): Promise<{ outcome: "recorded"; reversalId: string } | { outcome: "not_found" | "closed" | "unreachable" }> {
  if (!request.originalPaymentId || !request.churchId) return { outcome: "not_found" };
  let list: any[];
  try {
    const response = await finixClient.listTransferReversals(request.originalPaymentId);
    list = response?._embedded?.reversals ?? response?._embedded?.transfers ?? [];
  } catch (err) {
    console.error(`Recovery: could not list reversals for refund request ${request.id}:`, err);
    return { outcome: "unreachable" };
  }
  const key = keyFor(request);
  const found = list.find((r) => r?.idempotency_id === key || r?.tags?.[ATTEMPT_KEY_TAG] === key);
  if (found) {
    const transfer = await prisma.finixTransfer.findFirst({ where: { finixTransferId: request.originalPaymentId, churchId: request.churchId } });
    await saveReversal(
      request.churchId,
      { finixTransferId: request.originalPaymentId, finixMerchantId: transfer?.finixMerchantId ?? null, currency: transfer?.currency ?? "USD" },
      found.tags?.source ?? "wgc_merchant_dashboard",
      request.amountCents ?? 0,
      found
    );
    await prisma.refundRequest.update({ where: { id: request.id }, data: { status: "SUCCEEDED" } });
    return { outcome: "recorded", reversalId: found.id };
  }
  if (request.createdAt.getTime() < Date.now() - GIVE_UP_AFTER_MS) {
    await prisma.refundRequest.update({ where: { id: request.id }, data: { status: "FAILED", reason: "No matching reversal at Finix after 1 hour" } });
    return { outcome: "closed" };
  }
  return { outcome: "not_found" };
}

export async function recoverStuckRefunds(options: { limit?: number } = {}) {
  const stuck = await sweepBatch((order, take) => prisma.refundRequest.findMany({
    where: { status: { in: IN_FLIGHT }, updatedAt: { lte: new Date(Date.now() - 2 * 60 * 1000) } },
    orderBy: { updatedAt: order },
    take,
  }), options.limit ?? 100);
  const summary = { checked: stuck.length, recovered: 0, closed: 0, errors: 0 };
  for (const request of stuck) {
    try {
      const result = await recoverRefund(request);
      if (result.outcome === "recorded") summary.recovered++;
      else if (result.outcome === "closed") summary.closed++;
      else if (result.outcome === "unreachable") summary.errors++;
    } catch (err) {
      console.error(`Recovery failed for RefundRequest ${request.id}:`, err);
      summary.errors++;
    }
  }
  return summary;
}

export async function issueRefund(params: {
  churchId: string;
  transfer: TransferRef;
  /** Omitted for "refund whatever is left". */
  amountCents?: number;
  requestedByEmail: string | null;
  source: string;
  tags: Record<string, string>;
  /** What can still be refunded, read inside the same locked transaction as the reservation. */
  remainingCents: (tx: Prisma.TransactionClient) => Promise<number>;
}): Promise<RefundOutcome> {
  const { churchId, transfer, requestedByEmail } = params;
  const originalPaymentId = transfer.finixTransferId;

  const reserve = () =>
    prisma.$transaction(async (tx) => {
      // Locks this charge for the length of this short transaction; Finix is never called inside it.
      await tx.finixTransfer.updateMany({ where: { finixTransferId: originalPaymentId, churchId }, data: { lastSyncedAt: new Date() } });
      const inFlight = await tx.refundRequest.findMany({ where: { churchId, originalPaymentId, status: { in: IN_FLIGHT } } });
      if (inFlight.length > 0) return { inFlight };
      const remaining = await params.remainingCents(tx);
      const amount = params.amountCents ?? remaining;
      if (amount <= 0 || amount > remaining) return { blocked: "The refund amount cannot exceed the remaining refundable balance.", status: 400 };
      const repeat = await tx.refundRequest.findFirst({
        where: { churchId, originalPaymentId, amountCents: amount, status: "SUCCEEDED", updatedAt: { gte: new Date(Date.now() - REPEAT_GUARD_MS) } },
      });
      if (repeat) return { blocked: "A refund for this exact amount was just issued. Refresh the page; if you mean to refund it again, wait a minute.", status: 409 };
      const request = await tx.refundRequest.create({ data: { churchId, originalPaymentId, requestedByEmail, amountCents: amount, status: "PROCESSING" } });
      return { request };
    });

  let reservation = await reserve();
  if (reservation.inFlight) {
    for (const earlier of reservation.inFlight) {
      if (Date.now() - earlier.updatedAt.getTime() < LOOK_UP_AFTER_MS) continue;
      const result = await recoverRefund(earlier);
      // The refund being asked for is the one whose answer was lost: report it, do not send another.
      if (result.outcome === "recorded" && (params.amountCents === undefined || params.amountCents === earlier.amountCents)) {
        return { kind: "already_done", reversalId: result.reversalId, amountCents: earlier.amountCents ?? 0 };
      }
    }
    reservation = await reserve();
    if (reservation.inFlight) return { kind: "blocked", status: 409, message: REFUND_CONFIRMING_MESSAGE };
  }
  if (!reservation.request) return { kind: "blocked", status: reservation.status ?? 400, message: reservation.blocked ?? "This refund cannot be issued." };

  const request = reservation.request;
  const key = keyFor(request);
  const amount = request.amountCents!;
  const mark = async (status: string) => {
    try {
      await prisma.refundRequest.update({ where: { id: request.id }, data: { status } });
    } catch (err) {
      console.error("Failed to update refund request:", err);
    }
  };

  let reversal: any;
  try {
    reversal = await finixClient.createTransferReversal(originalPaymentId, {
      ...(params.amountCents !== undefined ? { refund_amount: params.amountCents } : {}),
      idempotency_id: key,
      tags: { ...params.tags, [ATTEMPT_KEY_TAG]: key },
    });
  } catch (err) {
    if (isDefinitiveRefusal(err)) {
      await mark("FAILED");
      return { kind: "refused", error: err };
    }
    await mark("UNKNOWN");
    return { kind: "unconfirmed", error: err };
  }

  try {
    await saveReversal(churchId, transfer, params.source, amount, reversal);
    await prisma.refundRequest.update({ where: { id: request.id }, data: { status: "SUCCEEDED" } });
  } catch (err) {
    await mark("UNKNOWN");
    return { kind: "unconfirmed", error: err };
  }
  return { kind: "done", reversal, amountCents: reversal.amount ?? amount };
}
