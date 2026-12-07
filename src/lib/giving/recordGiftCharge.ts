import { Prisma, type Payment } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { classifyTransferState } from "@/lib/payments/transferOutcome";
import { sendDonationReceipt, notifyMerchantOfNewDonation } from "@/lib/giving/generateReceipt";
import { sendReceiptEmail } from "@/lib/giving/sendReceiptEmail";
import { sendPaymentFailedEmail } from "@/lib/giving/sendPaymentFailedEmail";
import { syncPaymentToQuickBooks } from "@/lib/integrations/quickbooks/sync";
import { triggerPlanningCenterSync } from "@/lib/integrations/planningcenter/syncTrigger";
import { computePledgeFulfillment } from "@/lib/pledges/pledgeFulfillment";
import { finalizeEventRegistration } from "@/lib/eventRegistration/registrationService";
import { recordBalancePayment } from "@/lib/eventRegistration/balance";
import { emitEventRegistrationPaid } from "@/lib/eventRegistration/registrationPaidEvent";
import { emitEvent } from "@/lib/events/emitEvent";
import { withLedgerRow } from "@/lib/ledger/loadLedger";
import { raisePossibleMatchForNewDonor } from "@/lib/donors/resolveOrCreateDonorWithMatchReview";

/**
 * The one place a gift charge or a new recurring gift is written to the database — used by the request that made it
 * and by recovery (lost answer, failed write, crash). Both record the same data, and the unique keys on
 * Payment.finixTransferId and FinixSubscription.finixSubscriptionId make the second writer a no-op, so counters,
 * receipts and events happen once.
 */

export type GiftSnapshot = {
  finixMerchantId: string;
  instrumentId: string;
  identityId: string | null;
  source: string;
  tags: Prisma.InputJsonValue;
  payment: Omit<Prisma.PaymentUncheckedCreateInput, "finixTransferId" | "status" | "paymentAttemptId">;
  givingLinkId: string | null;
  claimedOneTimeLinkId: string | null;
  eventRegistrationId: string | null;
  /** Absent on snapshots saved before deposits existed. */
  eventInstallment?: "FULL" | "DEPOSIT" | "BALANCE" | null;
  sendReceipt: boolean;
  newDonor: { name: string; email: string; phone: string | null } | null;
  campaignRef: string | null;
};

export type ChargedTransfer = { id: string; state?: string | null; type?: string | null; failure_code?: string | null };

const isDuplicate = (err: unknown) => (err as { code?: string } | null)?.code === "P2002";

export async function recordGiftCharge(transfer: ChargedTransfer, attemptId: string, snap: GiftSnapshot): Promise<{ payment: Payment; created: boolean }> {
  const state = transfer.state ?? "PENDING";
  const churchId = snap.payment.churchId;
  const totalCents = snap.payment.amountCents;

  await prisma.finixTransfer.upsert({
    where: { finixTransferId: transfer.id },
    create: {
      finixTransferId: transfer.id,
      churchId,
      finixMerchantId: snap.finixMerchantId,
      finixPaymentInstrumentId: snap.instrumentId,
      type: transfer.type ?? "DEBIT",
      state,
      failureCode: transfer.failure_code ?? undefined,
      amountCents: totalCents,
      currency: "USD",
      source: snap.source,
      tagsJson: snap.tags,
      createdAtFinix: new Date(),
      lastSyncedAt: new Date(),
    },
    update: { state: transfer.state ?? undefined, lastSyncedAt: new Date() },
  });

  const attemptUpdate = { status: state.toUpperCase(), finixTransferId: transfer.id, donorId: snap.payment.donorId ?? undefined };
  const existing = await prisma.payment.findFirst({ where: { finixTransferId: transfer.id } });
  if (existing) {
    await prisma.paymentAttempt.update({ where: { id: attemptId }, data: attemptUpdate });
    return { payment: existing, created: false };
  }

  const succeeded = state.toUpperCase() === "SUCCEEDED";
  const writes: Prisma.PrismaPromise<unknown>[] = [
    prisma.payment.create({ data: { ...snap.payment, finixTransferId: transfer.id, status: state, paymentAttemptId: attemptId } }),
    prisma.paymentAttempt.update({ where: { id: attemptId }, data: attemptUpdate }),
  ];
  if (snap.givingLinkId) {
    const linkData: Prisma.GivingLinkUpdateInput = { totalAttempts: { increment: 1 }, lastUsedAt: new Date() };
    if (succeeded) {
      linkData.successfulDonations = { increment: 1 };
      linkData.totalCollectedCents = { increment: totalCents };
    } else if (snap.claimedOneTimeLinkId && classifyTransferState(state) === "declined") {
      // Only a confirmed decline frees a one-time link; an unconfirmed charge may still go through.
      linkData.status = "ACTIVE";
    }
    writes.push(prisma.givingLink.update({ where: { id: snap.givingLinkId }, data: linkData }));
  }

  try {
    const [payment] = await prisma.$transaction(writes);
    return { payment: payment as Payment, created: true };
  } catch (err) {
    if (!isDuplicate(err)) throw err;
    const raced = await prisma.payment.findFirst({ where: { finixTransferId: transfer.id } });
    if (!raced) throw err;
    return { payment: raced, created: false };
  }
}

/** Pledge, event registration and campaign credit. Never turns a recorded payment into an error. */
export async function applyGiftEffects(payment: Payment, state: string | null | undefined, snap: GiftSnapshot): Promise<void> {
  const value = (state || "").toUpperCase();
  const churchId = snap.payment.churchId;
  if (value === "SUCCEEDED" && snap.payment.pledgeId) {
    try {
      await computePledgeFulfillment(snap.payment.pledgeId);
    } catch (err) {
      console.error("Failed to update pledge fulfillment:", err);
    }
  }
  // Confirmed once the charge is accepted (SUCCEEDED, or PENDING for ACH). A declined charge leaves it PENDING so
  // the registrant can retry with another card.
  if (snap.eventRegistrationId && (value === "SUCCEEDED" || value === "PENDING")) {
    try {
      const paidAt = value === "SUCCEEDED" ? new Date() : null;
      if (snap.eventInstallment === "BALANCE") {
        await recordBalancePayment(snap.eventRegistrationId, { paymentId: payment.id, paidAt });
      } else {
        await finalizeEventRegistration(snap.eventRegistrationId, { donorId: payment.donorId!, paymentId: payment.id, paidAt });
      }
    } catch (err) {
      console.error("Failed to finalize event registration:", err);
    }
  }
  if (value === "SUCCEEDED" && snap.campaignRef) {
    try {
      await prisma.givingCampaignRecipient.updateMany({
        where: { trackingToken: snap.campaignRef, churchId, paidAt: null },
        data: { paidAt: new Date(), paymentId: payment.id },
      });
    } catch (err) {
      console.error("Failed to attribute payment to campaign recipient:", err);
    }
  }
}

/**
 * Receipt, merchant notice, QuickBooks, Planning Center, the donation.created event and the possible-duplicate-donor
 * check, in this order (the event's ledger row carries the receipt number). Only for a succeeded gift;
 * a failed one gets the payment-failed email instead.
 */
export async function sendGiftNotifications(payment: Payment, state: string | null | undefined, snap: GiftSnapshot): Promise<void> {
  if ((state || "").toUpperCase() === "FAILED") {
    await sendPaymentFailedEmail(payment.id, snap.payment.churchId);
    return;
  }
  if ((state || "").toUpperCase() !== "SUCCEEDED") return;
  const churchId = snap.payment.churchId;
  const step = async (label: string, work: () => unknown) => {
    try {
      await work();
    } catch (err) {
      console.error(`Failed to ${label}:`, err);
    }
  };
  if (snap.sendReceipt) await step("send donation receipt", () => sendDonationReceipt(payment.id, churchId));
  // Gated only by the organization's own notification preference, not by the donor-receipt setting.
  await step("notify merchant of new donation", () => notifyMerchantOfNewDonation(payment.id, churchId));
  await step("sync payment to QuickBooks", () => syncPaymentToQuickBooks(payment.id));
  await step("sync payment to Planning Center", () => triggerPlanningCenterSync(payment.id));
  await step("emit donation.created event", async () =>
    emitEvent({
      type: "donation.created",
      churchId,
      data: await withLedgerRow(churchId, payment.id, {
        paymentId: payment.id,
        donorId: payment.donorId,
        amountCents: payment.amountCents,
        donationAmountCents: payment.donationAmountCents,
        givingLinkId: snap.givingLinkId,
      }),
    })
  );
  if (snap.eventRegistrationId) await step("emit event.registration.paid event", () => emitEventRegistrationPaid(churchId, payment.id));
  const donor = snap.newDonor;
  if (donor) {
    await step("check new donor for possible duplicates", () =>
      raisePossibleMatchForNewDonor({
        churchId,
        donorId: payment.donorId!,
        name: donor.name,
        email: donor.email,
        phone: donor.phone,
        sourceType: "ONLINE_DONATION",
        sourceId: payment.id,
        donationAmountCents: payment.amountCents,
        donationDate: payment.createdAt,
      })
    );
  }
}

export type SubscriptionSnapshot = {
  finixMerchantId: string;
  subscription: Omit<Prisma.FinixSubscriptionUncheckedCreateInput, "finixSubscriptionId" | "state" | "nextBillingDate" | "startedAt" | "lastSyncedAt">;
  givingLinkId: string | null;
  claimedOneTimeLinkId: string | null;
  receipt: { email: string; name: string; organizationName: string } | null;
};

export async function recordSubscription(
  subscription: { id: string; state?: string | null; nextBillingDate?: Date | null },
  attemptId: string,
  snap: SubscriptionSnapshot
): Promise<{ created: boolean }> {
  const attemptUpdate = { status: "SUCCEEDED", donorId: snap.subscription.donorId ?? undefined };
  const key = { finixSubscriptionId: subscription.id };
  const existing = await prisma.finixSubscription.findUnique({ where: key });
  if (existing) {
    // A webhook may have saved the bare processor record first; the signup details are added to it once.
    let filled = false;
    if (existing.donationAmountCents == null) {
      const { count } = await prisma.finixSubscription.updateMany({ where: { ...key, donationAmountCents: null }, data: snap.subscription });
      filled = count === 1;
      if (filled && snap.givingLinkId) {
        await prisma.givingLink.update({ where: { id: snap.givingLinkId }, data: { totalAttempts: { increment: 1 }, lastUsedAt: new Date() } });
      }
    }
    await prisma.paymentAttempt.update({ where: { id: attemptId }, data: attemptUpdate });
    return { created: filled };
  }
  const writes: Prisma.PrismaPromise<unknown>[] = [
    prisma.finixSubscription.create({
      data: {
        ...snap.subscription,
        finixSubscriptionId: subscription.id,
        state: subscription.state ?? "ACTIVE",
        nextBillingDate: subscription.nextBillingDate ?? null,
        startedAt: new Date(),
        lastSyncedAt: new Date(),
      },
    }),
    prisma.paymentAttempt.update({ where: { id: attemptId }, data: attemptUpdate }),
  ];
  if (snap.givingLinkId) {
    writes.push(prisma.givingLink.update({ where: { id: snap.givingLinkId }, data: { totalAttempts: { increment: 1 }, lastUsedAt: new Date() } }));
  }
  try {
    await prisma.$transaction(writes);
    return { created: true };
  } catch (err) {
    if (!isDuplicate(err)) throw err;
    return { created: false };
  }
}

export async function sendSubscriptionNotifications(finixSubscriptionId: string, snap: SubscriptionSnapshot): Promise<void> {
  const { churchId, donorId, amountCents, billingInterval } = snap.subscription;
  try {
    await emitEvent({
      type: "recurring.created",
      churchId: churchId!,
      data: { finixSubscriptionId, donorId, amountCents, billingInterval, givingLinkId: snap.givingLinkId },
    });
  } catch (err) {
    console.error("Failed to emit recurring.created event:", err);
  }
  if (snap.receipt) {
    try {
      await sendReceiptEmail(snap.receipt.email, snap.receipt.name, snap.receipt.organizationName, amountCents!, true, billingInterval!, churchId!, donorId!);
    } catch (err) {
      console.error("Failed to send recurring gift confirmation:", err);
    }
  }
}
