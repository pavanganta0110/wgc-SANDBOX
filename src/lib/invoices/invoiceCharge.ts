import type { InvoicePaymentAttempt, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { finixClient } from "@/lib/finix/client";
import { ATTEMPT_KEY_TAG, loadChargeSnapshot } from "@/lib/payments/chargeSnapshot";
import { calculateInvoiceBalance } from "./invoiceMoney";
import { computeDerivedInvoiceStatus, type InvoiceStatus } from "./invoiceStatus";
import { calculateCharitablePortionForPayment } from "./invoiceClassification";
import { logDashboardAction } from "@/lib/dashboardAudit";
import { sendWgcAdminEmail } from "@/lib/email";
import { sweepBatch } from "@/lib/payments/sweepBatch";

/**
 * Invoice charges: holding the balance while a charge is in flight, writing the result once, and recovering attempts
 * that never got an answer. Nothing here creates, retries or reverses a charge.
 */

export type InvoiceChargeSnapshot = {
  invoiceId: string;
  churchId: string;
  finixMerchantId: string;
  instrumentId: string;
  identityId: string;
  method: "CARD" | "ACH" | "APPLE_PAY" | "GOOGLE_PAY";
  amountCents: number;
  totalCents: number;
  processingFeeCents: number;
  feeContributionCents: number;
  customerCoveredFee: boolean;
  tags: Prisma.InputJsonValue;
  payer: { name: string; email: string };
};

const IN_FLIGHT = ["PROCESSING", "UNKNOWN"];
const PAID = ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"];

export type Reservation =
  | { ok: true; attempt: { id: string } }
  | { ok: false; reason: "other_payment_in_progress" }
  | { ok: false; reason: "balance_changed"; availableCents: number };

/**
 * Claims the invoice for one charge. The invoice row is locked for this short transaction (no external calls inside),
 * so two tabs cannot both see the same open balance and both pay it. Bank payments still pending count as spoken for.
 */
export async function reserveInvoiceAttempt(params: {
  invoiceId: string;
  totalCents: number;
  amountCents: number;
  existing: { id: string; status: string } | null;
  create: Prisma.InvoicePaymentAttemptUncheckedCreateInput;
}): Promise<Reservation> {
  return prisma.$transaction(async (tx) => {
    await tx.invoice.update({ where: { id: params.invoiceId }, data: { updatedAt: new Date() } });

    const inFlight = await tx.invoicePaymentAttempt.findMany({
      where: { invoiceId: params.invoiceId, status: { in: IN_FLIGHT } },
      select: { id: true },
    });
    if (inFlight.length > 0) return { ok: false as const, reason: "other_payment_in_progress" as const };

    const payments = await tx.invoicePayment.findMany({ where: { invoiceId: params.invoiceId, status: { in: [...PAID, "PENDING"] } } });
    const paid = calculateInvoiceBalance({ totalCents: params.totalCents, payments: payments.filter((p) => PAID.includes(p.status)) });
    const pendingCents = payments.filter((p) => p.status === "PENDING").reduce((sum, p) => sum + p.grossAmountCents, 0);
    const availableCents = Math.max(0, paid.balanceCents - pendingCents);
    if (params.amountCents > availableCents) return { ok: false as const, reason: "balance_changed" as const, availableCents };

    if (params.existing) {
      const claimed = await tx.invoicePaymentAttempt.updateMany({
        where: { id: params.existing.id, status: params.existing.status },
        data: { status: "PROCESSING", amountCents: params.create.amountCents, updatedAt: new Date() },
      });
      if (claimed.count === 0) return { ok: false as const, reason: "other_payment_in_progress" as const };
      return { ok: true as const, attempt: { id: params.existing.id } };
    }
    const attempt = await tx.invoicePaymentAttempt.create({ data: params.create });
    return { ok: true as const, attempt: { id: attempt.id } };
  });
}

export function invoicePaymentStatusFor(state: string | null | undefined): "SUCCEEDED" | "FAILED" | "PENDING" {
  const value = (state || "PENDING").toUpperCase();
  return value === "SUCCEEDED" ? "SUCCEEDED" : value === "FAILED" || value === "CANCELED" ? "FAILED" : "PENDING";
}

/** Writes a charge Finix accepted. Safe to call twice: the unique InvoicePayment.finixTransferId makes the second a no-op. */
export async function recordInvoiceCharge(
  transfer: { id: string; state?: string | null; type?: string | null },
  attemptId: string,
  snap: InvoiceChargeSnapshot
): Promise<{ paymentId: string; paymentStatus: "SUCCEEDED" | "FAILED" | "PENDING"; invoiceStatus: string | null; created: boolean }> {
  const paymentStatus = invoicePaymentStatusFor(transfer.state);
  const attemptUpdate = { status: paymentStatus, finixTransferId: transfer.id };

  const already = async () => {
    const payment = await prisma.invoicePayment.findFirst({ where: { finixTransferId: transfer.id } });
    if (!payment) return null;
    await prisma.invoicePaymentAttempt.update({ where: { id: attemptId }, data: attemptUpdate });
    return { paymentId: payment.id, paymentStatus, invoiceStatus: null, created: false };
  };
  const existing = await already();
  if (existing) return existing;

  const now = new Date();
  let result: { paymentId: string; invoiceStatus: string | null };
  try {
    result = await prisma.$transaction(async (tx) => {
      // Lock the invoice first so its running totals are never computed from a stale read.
      await tx.invoice.update({ where: { id: snap.invoiceId }, data: { updatedAt: now } });
      const invoice = await tx.invoice.findUnique({ where: { id: snap.invoiceId } });
      const earlier = await tx.invoicePayment.findMany({ where: { invoiceId: snap.invoiceId, status: { in: PAID } } });

      await tx.invoicePaymentAttempt.update({ where: { id: attemptId }, data: attemptUpdate });
      const payment = await tx.invoicePayment.create({
        data: {
          invoiceId: snap.invoiceId,
          churchId: snap.churchId,
          source: "FINIX",
          method: snap.method,
          grossAmountCents: snap.amountCents,
          processingFeeCents: snap.processingFeeCents,
          netAmountCents: snap.totalCents - snap.processingFeeCents,
          feeContributionCents: snap.feeContributionCents,
          totalChargedCents: snap.totalCents,
          customerCoveredFee: snap.customerCoveredFee,
          status: paymentStatus,
          finixTransferId: transfer.id,
          invoicePaymentAttemptId: attemptId,
        },
      });

      let invoiceStatus: string | null = (invoice?.status as string) ?? null;
      if (paymentStatus === "SUCCEEDED" && invoice) {
        const before = calculateInvoiceBalance({ totalCents: invoice.totalCents, payments: earlier });
        const amountPaidCents = before.amountPaidCents + snap.amountCents;
        const balanceCents = Math.max(0, invoice.totalCents - amountPaidCents);
        invoiceStatus = computeDerivedInvoiceStatus({
          currentStatus: invoice.status as InvoiceStatus,
          balanceCents,
          totalCents: invoice.totalCents,
          hasBeenViewed: true,
          dueDate: invoice.dueDate,
          now,
        });
        await tx.invoice.update({
          where: { id: invoice.id },
          data: { amountPaidCents, balanceCents, status: invoiceStatus, paidAt: invoiceStatus === "PAID" ? now : invoice.paidAt },
        });
        await tx.invoiceActivity.create({
          data: {
            invoiceId: invoice.id,
            churchId: snap.churchId,
            activityType: "invoice.payment_received",
            metadata: {
              amountCents: snap.amountCents,
              method: snap.method,
              finixTransferId: transfer.id,
              payerName: snap.payer.name,
              payerEmail: snap.payer.email,
              charitablePortionCents: calculateCharitablePortionForPayment({
                classification: invoice.classification as "GOODS_OR_SERVICES" | "CHARITABLE_DONATION" | "PARTIAL_DONATION",
                totalCents: invoice.totalCents,
                charitablePortionCents: invoice.charitablePortionCents,
                paymentGrossCents: snap.amountCents,
              }),
            },
          },
        });
      }

      await tx.finixTransfer.upsert({
        where: { finixTransferId: transfer.id },
        create: {
          finixTransferId: transfer.id,
          churchId: snap.churchId,
          finixMerchantId: snap.finixMerchantId,
          finixPaymentInstrumentId: snap.instrumentId,
          finixBuyerIdentityId: snap.identityId,
          type: transfer.type ?? "DEBIT",
          state: transfer.state ?? "PENDING",
          amountCents: snap.totalCents,
          currency: "USD",
          source: "wgc_invoice_payment",
          tagsJson: snap.tags,
          createdAtFinix: now,
          lastSyncedAt: now,
        },
        update: { state: transfer.state ?? undefined, lastSyncedAt: now },
      });
      return { paymentId: payment.id, invoiceStatus };
    });
  } catch (err) {
    if ((err as { code?: string })?.code !== "P2002") throw err;
    const raced = await already();
    if (!raced) throw err;
    return raced;
  }
  return { ...result, paymentStatus, created: true };
}

export async function sendInvoiceChargeNotifications(paymentId: string, transferId: string, snap: InvoiceChargeSnapshot): Promise<void> {
  try {
    await logDashboardAction({
      churchId: snap.churchId,
      action: "invoice.payment_received",
      entityType: "invoice",
      entityId: snap.invoiceId,
      metadata: { amountCents: snap.amountCents, method: snap.method, finixTransferId: transferId, payerEmail: snap.payer.email },
    });
    const { sendInvoicePaymentReceiptEmail } = await import("./invoiceEmails");
    await sendInvoicePaymentReceiptEmail(snap.invoiceId, paymentId);
  } catch (err) {
    console.error("Failed to send invoice payment notifications:", err);
  }
}

export type InvoiceRecovery =
  | { outcome: "recorded" | "already"; transferId: string; state: string }
  | { outcome: "not_found" }
  | { outcome: "needs_review"; detail: string }
  | { outcome: "unreachable" };

export async function recoverInvoiceAttempt(attempt: InvoicePaymentAttempt): Promise<InvoiceRecovery> {
  let transfer: any;
  try {
    transfer = await finixClient.findTransferByIdempotencyId(attempt.idempotencyKey);
  } catch (err) {
    console.error(`Recovery: could not look up the charge for invoice attempt ${attempt.id}:`, err);
    return { outcome: "unreachable" };
  }
  if (!transfer) return { outcome: "not_found" };
  if (typeof transfer.amount === "number" && transfer.amount !== attempt.amountCents) {
    return { outcome: "needs_review", detail: `Finix transfer ${transfer.id} is for ${transfer.amount} cents but the invoice attempt was for ${attempt.amountCents}.` };
  }
  const snapshot = await loadChargeSnapshot<InvoiceChargeSnapshot>(attempt.idempotencyKey);
  if (!snapshot || snapshot.data.churchId !== attempt.churchId) {
    return { outcome: "needs_review", detail: `Finix transfer ${transfer.id} for an invoice has no saved details to record it from.` };
  }
  const recorded = await recordInvoiceCharge(transfer, attempt.id, snapshot.data);
  if (recorded.created && recorded.paymentStatus === "SUCCEEDED") {
    await sendInvoiceChargeNotifications(recorded.paymentId, transfer.id, snapshot.data);
  }
  return { outcome: recorded.created ? "recorded" : "already", transferId: transfer.id, state: recorded.paymentStatus };
}

export async function recoverInvoiceByTag(entity: { tags?: Record<string, string> | null }): Promise<InvoiceRecovery | null> {
  const key = entity.tags?.[ATTEMPT_KEY_TAG];
  if (!key) return null;
  const attempt = await prisma.invoicePaymentAttempt.findUnique({ where: { idempotencyKey: key } });
  if (!attempt) return null;
  // The request that made this charge may still be running; it records it itself.
  if (attempt.status === "PROCESSING" && Date.now() - new Date(attempt.updatedAt).getTime() < 25_000) return null;
  return recoverInvoiceAttempt(attempt);
}

const REVIEW_MARKER = "NEEDS_REVIEW";

export async function recoverStuckInvoiceAttempts(options: { olderThanMs?: number; limit?: number } = {}) {
  const { olderThanMs = 2 * 60 * 1000, limit = 100 } = options;
  const stuck = await sweepBatch((order, take) => prisma.invoicePaymentAttempt.findMany({
    where: {
      status: { in: IN_FLIGHT },
      finixTransferId: null,
      updatedAt: { lte: new Date(Date.now() - olderThanMs) },
      OR: [{ failureCode: null }, { failureCode: { not: REVIEW_MARKER } }],
    },
    orderBy: { updatedAt: order },
    take,
  }), limit);
  const summary = { checked: stuck.length, recovered: 0, closed: 0, flagged: 0, errors: 0 };
  for (const attempt of stuck) {
    try {
      const result = await recoverInvoiceAttempt(attempt);
      if (result.outcome === "recorded" || result.outcome === "already") summary.recovered++;
      else if (result.outcome === "unreachable") summary.errors++;
      else if (result.outcome === "needs_review") {
        const church = await prisma.church.findUnique({ where: { id: attempt.churchId } });
        await sendWgcAdminEmail({
          merchantName: church?.name || attempt.churchId,
          contactEmail: church?.primaryContactEmail || "unknown",
          finixMerchantId: church?.finixMerchantId || undefined,
          newStatus: "ORPHANED_CHARGE",
          whatHappened: `${result.detail} Invoice attempt ${attempt.id}.`,
          actionNeeded: "Check Finix, then record the invoice payment in WGC or refund it.",
          adminDashboardLink: `${process.env.NEXT_PUBLIC_APP_URL || "https://www.wgcpayments.com"}/admin/merchants`,
          customSubject: `[Action Needed] Unresolved invoice charge for ${church?.name || attempt.churchId}`,
        });
        await prisma.invoicePaymentAttempt.update({ where: { id: attempt.id }, data: { failureCode: REVIEW_MARKER, failureMessage: result.detail.slice(0, 500) } });
        summary.flagged++;
      } else if (attempt.updatedAt.getTime() < Date.now() - 60 * 60 * 1000) {
        await prisma.invoicePaymentAttempt.update({
          where: { id: attempt.id },
          data: { status: "FAILED", failureCode: "ABANDONED", failureMessage: "No matching Finix transfer found after 1 hour" },
        });
        summary.closed++;
      }
    } catch (err) {
      console.error(`Recovery failed for InvoicePaymentAttempt ${attempt.id}:`, err);
      summary.errors++;
    }
  }
  return summary;
}
