import { NextResponse } from "next/server";
import type { PaymentAttempt } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { finixClient } from "@/lib/finix/client";
import { parseFinixDate } from "@/lib/finix/parseFinixDate";
import { sendWgcAdminEmail } from "@/lib/email";
import { recoverStuckInvoiceAttempts } from "@/lib/invoices/invoiceCharge";
import { recoverStuckRefunds } from "@/lib/payments/refunds";
import { recoverStuckSetupLinks } from "@/lib/subscriptions/completeSetupLink";
import { isAttemptUnresolved } from "@/lib/payments/transferOutcome";
import { confirmingPaymentResponse } from "@/lib/payments/chargeFailure";
import { ATTEMPT_KEY_TAG, loadChargeSnapshot } from "@/lib/payments/chargeSnapshot";
import {
  applyGiftEffects,
  recordGiftCharge,
  recordSubscription,
  sendGiftNotifications,
  sendSubscriptionNotifications,
  type GiftSnapshot,
  type SubscriptionSnapshot,
} from "@/lib/giving/recordGiftCharge";
import { sweepBatch } from "@/lib/payments/sweepBatch";

/**
 * Repairs attempts that never got an answer: reads Finix, and writes what actually happened. It never creates, retries
 * or reverses a charge or a subscription.
 */

export type RecoveryResult =
  | { outcome: "recorded" | "already"; transferId?: string; subscriptionId?: string; state: string }
  | { outcome: "not_found"; kind: "GIFT" | "SUBSCRIPTION" }
  | { outcome: "needs_review"; detail: string }
  | { outcome: "unreachable" };

const STUCK_ALERT_MARKER = "ORPHANED_CHARGE_ALERTED";
const CLOSE_AFTER_MS = 60 * 60 * 1000;

async function recoverSubscription(attempt: PaymentAttempt, snap: SubscriptionSnapshot, known?: { id: string; state?: string | null; next_billing_date?: unknown }): Promise<RecoveryResult> {
  let found: any = known;
  if (!found) {
    try {
      const response = await finixClient.listSubscriptions(snap.finixMerchantId);
      const list: any[] = response?._embedded?.subscriptions ?? [];
      found = list.find((s) => s?.tags?.[ATTEMPT_KEY_TAG] === attempt.idempotencyId);
    } catch (err) {
      console.error(`Recovery: could not list subscriptions for attempt ${attempt.id}:`, err);
      return { outcome: "unreachable" };
    }
  }
  if (!found) return { outcome: "not_found", kind: "SUBSCRIPTION" };
  const { created } = await recordSubscription(
    { id: found.id, state: found.state, nextBillingDate: parseFinixDate(found.next_billing_date) },
    attempt.id,
    snap
  );
  if (created) await sendSubscriptionNotifications(found.id, snap);
  return { outcome: created ? "recorded" : "already", subscriptionId: found.id, state: "SUCCEEDED" };
}

export async function recoverPaymentAttempt(attempt: PaymentAttempt): Promise<RecoveryResult> {
  const snapshot = await loadChargeSnapshot<GiftSnapshot | SubscriptionSnapshot>(attempt.idempotencyId);
  if (snapshot?.kind === "SUBSCRIPTION") return recoverSubscription(attempt, snapshot.data as SubscriptionSnapshot);

  let transfer: any;
  try {
    transfer = await finixClient.findTransferByIdempotencyId(attempt.idempotencyId);
  } catch (err) {
    console.error(`Recovery: could not look up the charge for attempt ${attempt.id}:`, err);
    return { outcome: "unreachable" };
  }
  if (!transfer) return { outcome: "not_found", kind: "GIFT" };

  if (typeof transfer.amount === "number" && transfer.amount !== attempt.totalCents) {
    return { outcome: "needs_review", detail: `Finix transfer ${transfer.id} is for ${transfer.amount} cents but the attempt was for ${attempt.totalCents}.` };
  }
  if (transfer.tags?.churchId && transfer.tags.churchId !== attempt.churchId) {
    return { outcome: "needs_review", detail: `Finix transfer ${transfer.id} is tagged for another organization.` };
  }
  if (!snapshot) {
    const recorded = await prisma.payment.findFirst({ where: { finixTransferId: transfer.id } });
    if (recorded) {
      await prisma.paymentAttempt.update({ where: { id: attempt.id }, data: { status: recorded.status.toUpperCase(), finixTransferId: transfer.id } });
      return { outcome: "already", transferId: transfer.id, state: recorded.status };
    }
    return { outcome: "needs_review", detail: `Finix transfer ${transfer.id} (state ${transfer.state}) has no WGC payment and no saved details to create one from.` };
  }

  const gift = snapshot.data as GiftSnapshot;
  const { payment, created } = await recordGiftCharge(transfer, attempt.id, gift);
  if (created) {
    await applyGiftEffects(payment, transfer.state, gift);
    await sendGiftNotifications(payment, transfer.state, gift);
  }
  return { outcome: created ? "recorded" : "already", transferId: transfer.id, state: transfer.state ?? "PENDING" };
}

/** Called by the webhook when Finix tells us about a charge or subscription carrying an attempt tag we have not recorded. */
export async function recoverFromFinixTags(entity: { id: string; state?: string | null; tags?: Record<string, string> | null; next_billing_date?: unknown }, kind: "TRANSFER" | "SUBSCRIPTION"): Promise<RecoveryResult | null> {
  const key = entity.tags?.[ATTEMPT_KEY_TAG];
  if (!key) return null;
  const attempt = await prisma.paymentAttempt.findUnique({ where: { idempotencyId: key } });
  if (!attempt) return null;
  // The request that made this charge may still be running; it records it itself.
  if (attempt.status === "PROCESSING" && Date.now() - new Date(attempt.updatedAt).getTime() < 25_000) return null;
  if (kind === "SUBSCRIPTION") {
    const snapshot = await loadChargeSnapshot<SubscriptionSnapshot>(key);
    if (snapshot?.kind !== "SUBSCRIPTION") return null;
    return recoverSubscription(attempt, snapshot.data, entity);
  }
  return recoverPaymentAttempt(attempt);
}

/**
 * A repeat of an attempt that must not be charged again. One that never got an answer is first checked against Finix
 * (once it has had time to finish); until it is settled the donor is told it is being confirmed.
 */
export async function replyForEarlierAttempt(attempt: PaymentAttempt, waitMs = 25_000) {
  if (!isAttemptUnresolved(attempt.status)) {
    // A succeeded attempt with no transfer is a recurring gift.
    const recurring = !attempt.finixTransferId && attempt.status === "SUCCEEDED";
    return NextResponse.json({ success: true, transferId: attempt.finixTransferId, state: attempt.status, duplicate: true, ...(recurring ? { recurring } : {}) });
  }
  if (Date.now() - new Date(attempt.updatedAt).getTime() >= waitMs) {
    try {
      const result = await recoverPaymentAttempt(attempt);
      if (result.outcome === "recorded" || result.outcome === "already") {
        return NextResponse.json({ success: true, transferId: result.transferId, subscriptionId: result.subscriptionId, state: result.state, duplicate: true });
      }
    } catch (err) {
      console.error("Failed to recover an earlier payment attempt:", err);
    }
  }
  return confirmingPaymentResponse();
}

async function alertForReview(attempt: PaymentAttempt, detail: string) {
  const church = await prisma.church.findUnique({ where: { id: attempt.churchId } });
  await sendWgcAdminEmail({
    merchantName: church?.name || attempt.churchId,
    contactEmail: church?.primaryContactEmail || "unknown",
    finixMerchantId: church?.finixMerchantId || undefined,
    newStatus: "ORPHANED_CHARGE",
    whatHappened: `${detail} PaymentAttempt ${attempt.id} (clientAttemptId ${attempt.clientAttemptId}, ${attempt.totalCents} cents) is unresolved.`,
    actionNeeded: "Check Finix, then record the payment or recurring gift in WGC, or refund or cancel it in Finix.",
    adminDashboardLink: `${process.env.NEXT_PUBLIC_APP_URL || "https://www.wgcpayments.com"}/admin/merchants`,
    customSubject: `[Action Needed] Unresolved Finix charge for ${church?.name || attempt.churchId}`,
  });
  await prisma.paymentAttempt.update({ where: { id: attempt.id }, data: { failureMessage: `${STUCK_ALERT_MARKER}: ${detail}`.slice(0, 500) } });
}

export async function recoverStuckAttempts(options: { olderThanMs?: number; limit?: number } = {}) {
  const { olderThanMs = 2 * 60 * 1000, limit = 100 } = options;
  const stuck = await sweepBatch((order, take) => prisma.paymentAttempt.findMany({
    where: {
      status: { in: ["PROCESSING", "UNKNOWN"] },
      finixTransferId: null,
      updatedAt: { lte: new Date(Date.now() - olderThanMs) },
      // A plain NOT would also drop every row whose failureMessage is empty.
      OR: [{ failureMessage: null }, { NOT: { failureMessage: { startsWith: STUCK_ALERT_MARKER } } }],
    },
    orderBy: { updatedAt: order },
    take,
  }), limit);

  const summary = { checked: stuck.length, recovered: 0, closed: 0, flagged: 0, errors: 0 };
  for (const attempt of stuck) {
    try {
      const result = await recoverPaymentAttempt(attempt);
      const old = attempt.updatedAt.getTime() < Date.now() - CLOSE_AFTER_MS;
      if (result.outcome === "recorded" || result.outcome === "already") summary.recovered++;
      else if (result.outcome === "needs_review") {
        await alertForReview(attempt, result.detail);
        summary.flagged++;
      } else if (result.outcome === "unreachable") summary.errors++;
      else if (result.outcome === "not_found" && old && result.kind === "SUBSCRIPTION") {
        await alertForReview(attempt, "A recurring gift was requested but no matching Finix subscription could be found.");
        summary.flagged++;
      } else if (result.outcome === "not_found" && old) {
        // Nothing at Finix after an hour: no charge was made.
        const snapshot = await loadChargeSnapshot<GiftSnapshot>(attempt.idempotencyId);
        await prisma.paymentAttempt.update({ where: { id: attempt.id }, data: { status: "FAILED", failureMessage: "Abandoned — no matching Finix transfer found after 1 hour" } });
        if (snapshot?.data.claimedOneTimeLinkId) {
          await prisma.givingLink.update({ where: { id: snapshot.data.claimedOneTimeLinkId }, data: { status: "ACTIVE" } });
        }
        summary.closed++;
      }
    } catch (err) {
      console.error(`Recovery failed for PaymentAttempt ${attempt.id}:`, err);
      summary.errors++;
    }
  }
  return summary;
}

let lastSweepAt = 0;
/**
 * Scheduled jobs run only once a day, so ordinary traffic also sweeps a few stuck attempts, at most once a minute per
 * server instance. Run it after the response has been sent.
 */
export async function maybeRecoverStuckAttempts(): Promise<void> {
  if (Date.now() - lastSweepAt < 60_000) return;
  lastSweepAt = Date.now();
  await recoverStuckAttempts({ limit: 5 });
  await recoverStuckInvoiceAttempts({ limit: 5 });
  await recoverStuckRefunds({ limit: 5 });
  await recoverStuckSetupLinks({ limit: 5 });
}
