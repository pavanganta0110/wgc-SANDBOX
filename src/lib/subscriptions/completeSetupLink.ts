import type { SubscriptionSetupLink } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { finixClient } from "@/lib/finix/client";
import { parseFinixDate } from "@/lib/finix/parseFinixDate";
import { sendWgcAdminEmail, sendWgcEmail } from "@/lib/email";
import { loadChargeSnapshot } from "@/lib/payments/chargeSnapshot";
import { formatCents } from "@/lib/format";
import { frequencyLabel } from "@/lib/subscriptions/subscriptionStatus";
import { sweepBatch } from "@/lib/payments/sweepBatch";

/**
 * Writes a recurring gift made from a setup link: the one place both the donor's request and recovery (lost answer,
 * failed write, crash) record it. Every step is safe to repeat, and the confirmation emails go out only from the call
 * that moves the link to COMPLETED. It never creates a subscription.
 */

const TERMS_VERSION = "2026-01-recurring-donor-v1";
const LOOK_UP_AFTER_MS = 25_000;
const CLOSE_AFTER_MS = 60 * 60 * 1000;
const ALERTED = "SETUP_ALERTED";

export const setupSnapshotKey = (linkId: string) => `setup-${linkId}`;

export type SetupLinkSnapshot = {
  finixMerchantId: string;
  organizationName: string;
  organizationEmail: string | null;
  donorId: string;
  identityId: string;
  instrumentId: string;
  firstName: string;
  lastName: string;
  email: string;
  ip: string | null;
  userAgent: string | null;
};

type FinixSub = { id: string; state?: string | null; next_billing_date?: unknown };

const isDuplicate = (err: unknown) => (err as { code?: string } | null)?.code === "P2002";
const isCanceled = (state: unknown) => String(state ?? "").toUpperCase().startsWith("CANCEL");

async function cancelReplaced(churchId: string, finixSubscriptionId: string) {
  const old = await prisma.finixSubscription.findFirst({ where: { finixSubscriptionId, churchId } });
  if (!old || isCanceled(old.state)) return;
  try {
    await finixClient.cancelSubscription(finixSubscriptionId);
  } catch (err) {
    const current = await finixClient.getSubscription(finixSubscriptionId).catch(() => null);
    if (!isCanceled(current?.state) && !current?.canceled_at) throw err;
  }
  await prisma.finixSubscription.update({
    where: { id: old.id },
    data: { canceledAt: new Date(), cancelReason: "Replaced via donor payment method update", state: "CANCELED", lastSyncedAt: new Date() },
  });
}

export async function recordSetupLinkSubscription(link: SubscriptionSetupLink, snap: SetupLinkSnapshot, sub: FinixSub) {
  const replaced = link.updateTargetFinixSubscriptionId
    ? await prisma.finixSubscription.findFirst({
        where: { finixSubscriptionId: link.updateTargetFinixSubscriptionId, churchId: link.churchId },
        select: { id: true, attributedUserId: true },
      })
    : null;

  const data = {
    churchId: link.churchId,
    donorId: snap.donorId,
    fundId: link.fundId,
    finixMerchantId: snap.finixMerchantId,
    finixBuyerIdentityId: snap.identityId,
    finixPaymentInstrumentId: snap.instrumentId,
    state: sub.state ?? "ACTIVE",
    amountCents: link.amountCents,
    currency: "USD",
    billingInterval: link.billingInterval,
    collectionMethod: "BILL_AUTOMATICALLY",
    nextBillingDate: parseFinixDate(sub.next_billing_date as any),
    startedAt: link.startDate,
    consentSource: "DONOR_DIRECT",
    supersedesSubscriptionId: replaced?.id ?? null,
    // A payment-method update continues an existing gift and keeps its attribution; a new setup link has none.
    attributedUserId: replaced?.attributedUserId ?? null,
    lastSyncedAt: new Date(),
  };
  const key = { finixSubscriptionId: sub.id };
  // A webhook may already have saved the bare processor record; the signup details are added to it once.
  const fill = () => prisma.finixSubscription.updateMany({ where: { ...key, consentSource: null }, data });
  if (await prisma.finixSubscription.findUnique({ where: key })) {
    await fill();
  } else {
    try {
      await prisma.finixSubscription.create({ data: { ...key, ...data } });
    } catch (err) {
      if (!isDuplicate(err)) throw err;
      await fill();
    }
  }

  // Cancelled only after the replacement is on record. A failure leaves the link held, and recovery tries again.
  if (link.updateTargetFinixSubscriptionId) await cancelReplaced(link.churchId, link.updateTargetFinixSubscriptionId);

  const instrument = await prisma.finixPaymentInstrumentSnapshot.findUnique({ where: { finixPaymentInstrumentId: snap.instrumentId } });
  const paymentMethodLastFour = instrument?.cardLast4 || instrument?.bankLast4 || null;
  const donorName = `${snap.firstName} ${snap.lastName}`.trim();

  if (!(await prisma.subscriptionConsent.findFirst({ where: { setupLinkId: link.id }, select: { id: true } }))) {
    await prisma.subscriptionConsent.create({
      data: {
        churchId: link.churchId,
        donorId: snap.donorId,
        finixSubscriptionId: sub.id,
        consentSource: "DONOR_DIRECT",
        termsVersion: TERMS_VERSION,
        ipAddress: snap.ip,
        userAgent: snap.userAgent,
        setupLinkId: link.id,
        recurringTermsSnapshot: {
          amountCents: link.amountCents,
          billingInterval: link.billingInterval,
          startDate: new Date(link.startDate).toISOString(),
          endDate: link.endDate ? new Date(link.endDate).toISOString() : null,
          organizationName: snap.organizationName,
        },
        donorNameSnapshot: donorName,
        donorEmailSnapshot: snap.email,
        amountCentsSnapshot: link.amountCents,
        frequencySnapshot: link.billingInterval,
        startDateSnapshot: link.startDate,
        paymentMethodLastFourSnapshot: paymentMethodLastFour,
        organizationNameSnapshot: snap.organizationName,
      },
    });
  }

  const { count } = await prisma.subscriptionSetupLink.updateMany({
    where: { id: link.id, status: { not: "COMPLETED" } },
    data: { status: "COMPLETED", completedAt: new Date(), donorId: snap.donorId, finixSubscriptionId: sub.id, failureReason: null },
  });

  // The gift is set up; an email failure must not reopen the link.
  if (count === 1) {
    try {
      await sendWgcEmail({
        to: snap.email,
        subject: `Your recurring donation to ${snap.organizationName} is set up`,
        title: "Recurring Donation Confirmed",
        badgeText: "Confirmed",
        badgeColor: "#10B981",
        bodyHtml: `<p>Thank you! Your recurring donation of <strong>${formatCents(link.amountCents)}</strong> (${frequencyLabel(link.billingInterval)}) to ${snap.organizationName} has been set up.</p>`,
      });
      if (snap.organizationEmail) {
        await sendWgcEmail({
          to: snap.organizationEmail,
          subject: `New recurring donation set up — ${formatCents(link.amountCents)}/${frequencyLabel(link.billingInterval)}`,
          title: "New Recurring Donation",
          badgeText: "New",
          badgeColor: "#10B981",
          bodyHtml: `<p>${donorName} (${snap.email}) set up a recurring donation of ${formatCents(link.amountCents)}, ${frequencyLabel(link.billingInterval)}.</p>`,
        });
      }
    } catch (err) {
      console.error("Failed to send recurring setup emails:", err);
    }
  }

  return { paymentMethodLastFour, donorName };
}

export type SetupRecovery = "recorded" | "not_found" | "no_details" | "unreachable";

/** Looks the subscription up at Finix by the link's tag and records it if it exists. */
export async function recoverSetupLink(link: SubscriptionSetupLink, known?: FinixSub): Promise<SetupRecovery> {
  const snapshot = await loadChargeSnapshot<SetupLinkSnapshot>(setupSnapshotKey(link.id));
  if (snapshot?.kind !== "SETUP_LINK") return "no_details";
  let found: any = known;
  if (!found) {
    try {
      const response = await finixClient.listSubscriptions(snapshot.data.finixMerchantId);
      const list: any[] = response?._embedded?.subscriptions ?? [];
      found = list.find((s) => s?.tags?.setupLinkId === link.id);
    } catch (err) {
      console.error(`Recovery: could not list subscriptions for setup link ${link.id}:`, err);
      return "unreachable";
    }
  }
  if (!found) return "not_found";
  await recordSetupLinkSubscription(link, snapshot.data, found);
  return "recorded";
}

/** For a held link met again (the donor reopened it, or a webhook named it). Leaves a request that may still be running alone. */
export async function recoverHeldSetupLink(where: { id: string } | { tokenHash: string }, known?: FinixSub): Promise<SetupRecovery | "not_held"> {
  const link = await prisma.subscriptionSetupLink.findUnique({ where });
  if (!link || link.status !== "COMPLETING") return "not_held";
  if (Date.now() - new Date(link.updatedAt).getTime() < LOOK_UP_AFTER_MS) return "not_held";
  return recoverSetupLink(link, known);
}

export async function recoverStuckSetupLinks(options: { limit?: number; olderThanMs?: number } = {}) {
  const { limit = 50, olderThanMs = 2 * 60 * 1000 } = options;
  const stuck = await sweepBatch((order, take) => prisma.subscriptionSetupLink.findMany({
    where: {
      status: "COMPLETING",
      updatedAt: { lte: new Date(Date.now() - olderThanMs) },
      // A plain NOT would also drop every row whose failureReason is empty.
      OR: [{ failureReason: null }, { NOT: { failureReason: { startsWith: ALERTED } } }],
    },
    orderBy: { updatedAt: order },
    take,
  }), limit);
  const summary = { checked: stuck.length, recovered: 0, flagged: 0, errors: 0 };
  for (const link of stuck) {
    try {
      const result = await recoverSetupLink(link);
      const old = new Date(link.updatedAt).getTime() < Date.now() - CLOSE_AFTER_MS;
      if (result === "recorded") summary.recovered++;
      else if (result === "unreachable") summary.errors++;
      else if (old) {
        // The link is never reopened without proof: a second recurring gift is worse than a held link.
        await sendWgcAdminEmail({
          merchantName: link.churchId,
          contactEmail: link.donorEmail,
          newStatus: "ORPHANED_CHARGE",
          whatHappened: `Recurring setup link ${link.id} has been held for over an hour and no matching Finix subscription was found.`,
          actionNeeded: "Check Finix for a subscription tagged with this setup link. If there is none, send the donor a new link.",
          adminDashboardLink: `${process.env.NEXT_PUBLIC_APP_URL || "https://www.wgcpayments.com"}/admin/merchants`,
          customSubject: "[Action Needed] Unfinished recurring gift setup",
        });
        await prisma.subscriptionSetupLink.update({ where: { id: link.id }, data: { failureReason: `${ALERTED}: no matching Finix subscription` } });
        summary.flagged++;
      }
    } catch (err) {
      console.error(`Recovery failed for setup link ${link.id}:`, err);
      summary.errors++;
    }
  }
  return summary;
}
