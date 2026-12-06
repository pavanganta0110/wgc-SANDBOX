import { prisma } from "@/lib/prisma";
import { calculateInvoiceBalance } from "./invoiceMoney";
import { computeDerivedInvoiceStatus, type InvoiceStatus } from "./invoiceStatus";

/**
 * Applies refunds (merchant) and ACH returns (bank) to the InvoicePayment for `originalTransferId`; does nothing for
 * transfers that are not invoice payments. The refunded amount is the sum of the settled reversals and returns on
 * record, never an increment, so a repeated or concurrent webhook changes nothing. Never rewrites gross or net.
 */
export async function reconcileInvoicePaymentReversal(originalTransferId: string, cause: "REFUND" | "ACH_RETURN") {
  const found = await prisma.invoicePayment.findFirst({ where: { finixTransferId: originalTransferId } });
  if (!found) return;

  const applied = await prisma.$transaction(async (tx) => {
    // Locks the invoice for the length of this short transaction.
    await tx.invoice.update({ where: { id: found.invoiceId }, data: { updatedAt: new Date() } });
    const invoicePayment = await tx.invoicePayment.findFirst({ where: { id: found.id } });
    const invoice = await tx.invoice.findUnique({ where: { id: found.invoiceId } });
    if (!invoicePayment || !invoice) return null;

    const reversals = await tx.finixRefundOrReversal.findMany({ where: { finixOriginalTransferId: originalTransferId, state: "SUCCEEDED" } });
    const returns = await tx.bankReturn.findMany({ where: { originalTransferId, state: "SUCCEEDED" } });
    const byId = new Map<string, number>();
    for (const r of reversals) byId.set(r.finixReversalId, r.amountCents ?? 0);
    for (const r of returns) byId.set(r.bankReturnId, r.amountCents ?? 0);
    const total = [...byId.values()].reduce((sum, cents) => sum + cents, 0);

    const newRefundedCents = Math.max(invoicePayment.refundedCents, Math.min(invoicePayment.grossAmountCents, total));
    const amountCents = newRefundedCents - invoicePayment.refundedCents;
    if (amountCents <= 0) return null;
    const newStatus = newRefundedCents >= invoicePayment.grossAmountCents ? "REFUNDED" : "PARTIALLY_REFUNDED";

    await tx.invoicePayment.update({ where: { id: invoicePayment.id }, data: { refundedCents: newRefundedCents, status: newStatus } });
    const payments = await tx.invoicePayment.findMany({
      where: { invoiceId: invoice.id, status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"] } },
    });
    const balance = calculateInvoiceBalance({ totalCents: invoice.totalCents, payments });
    const derivedStatus = computeDerivedInvoiceStatus({
      currentStatus: invoice.status as InvoiceStatus,
      balanceCents: balance.balanceCents,
      totalCents: invoice.totalCents,
      hasBeenViewed: Boolean(invoice.firstViewedAt),
      dueDate: invoice.dueDate,
    });
    await tx.invoice.update({
      where: { id: invoice.id },
      data: { amountPaidCents: balance.amountPaidCents, refundedCents: balance.refundedCents, balanceCents: balance.balanceCents, status: derivedStatus },
    });
    await tx.invoiceActivity.create({
      data: {
        invoiceId: invoice.id,
        churchId: invoice.churchId,
        activityType: "invoice.payment_refunded",
        metadata: { finixTransferId: originalTransferId, amountCents, newRefundedCents, newStatus },
      },
    });
    return { invoice, invoicePaymentId: invoicePayment.id, amountCents, newRefundedCents, newStatus };
  });
  if (!applied) return;

  try {
    const { recordInvoiceUsageEvent } = await import("@/lib/billing/invoiceUsageLedger");
    await recordInvoiceUsageEvent({
      organizationId: applied.invoice.churchId,
      invoiceId: applied.invoice.id,
      invoicePaymentId: applied.invoicePaymentId,
      eventType: cause === "ACH_RETURN" ? "INVOICE_PAYMENT_REVERSED" : applied.newStatus === "REFUNDED" ? "INVOICE_REFUNDED" : "INVOICE_PARTIALLY_PAID",
      amountPaidCents: applied.amountCents,
      idempotencyKey: `${originalTransferId}:${cause}:${applied.newRefundedCents}`,
    });
  } catch (err) {
    console.error("Invoice usage ledger recording failed (non-fatal):", err);
  }
}
