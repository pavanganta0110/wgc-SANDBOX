import { prisma } from "@/lib/prisma";
import { finixClient } from "@/lib/finix/client";
import { isDefinitiveRefusal } from "@/lib/payments/chargeFailure";
import { buildTrustedFinixTags, resolveProcessingMerchant } from "@/lib/billing/paymentRouting";
import { logBillingAuditEvent } from "@/lib/billing/billingAudit";
import { AI_ADDON_TRIAL_DAYS, AI_ADDON_MONTHLY_CENTS, AI_ADDON_TERMS_VERSION } from "@/lib/billing/aiAddonPlan";

/**
 * The paid Ask WGC add-on: its own monthly Finix subscription on the card or bank already on file for the
 * organization's WGC billing. Only subscribe() ever creates a Finix subscription.
 */

const CHARGE_TYPE = "WGC_AI_ADDON_SUBSCRIPTION" as const;
/** How long an unanswered sign-up must be before, with nothing found at Finix, it may be tried again. */
const RETRY_AFTER_MS = 15 * 60_000;
const CONFIRMING = "We're still confirming your last sign-up. Please don't try again yet; contact support@wgcpayments.com if this continues.";

export class AiAddonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiAddonError";
  }
}

type Row = { status: string; gracePeriodEndsAt: Date | null; accessEndsAt?: Date | null } | null;

/** Paid up, a failed payment still inside its grace period, or cancelled but still inside the month already paid for. */
export function addonGivesAccess(row: Row, now = new Date()): boolean {
  if (!row) return false;
  if (row.status === "ACTIVE") return true;
  if (row.status === "CANCELED") return !!row.accessEndsAt && row.accessEndsAt > now;
  return row.status === "PAST_DUE" && !!row.gracePeriodEndsAt && row.gracePeriodEndsAt > now;
}

export async function hasAskAddon(organizationId: string): Promise<boolean> {
  return addonGivesAccess(
    await prisma.aiAddonSubscription.findUnique({ where: { organizationId }, select: { status: true, gracePeriodEndsAt: true, accessEndsAt: true } })
  );
}

/** One calendar month after a date, clamped to the shorter month (Jan 31 -> Feb 28). */
export function addOneMonth(d: Date): Date {
  const r = new Date(d);
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + 1);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}

type Actor = { organizationId: string; userId?: string; email?: string };

export async function subscribeToAskAddon({ organizationId, userId, email }: Actor) {
  const church = await prisma.church.findUnique({ where: { id: organizationId }, select: { partnerId: true } });
  if (!church) throw new AiAddonError("Organization not found.");
  // A partner pays for its organizations' WGC plan, so a partner-billed organization is never charged on any card
  // but the one it adds for this add-on itself; Ask WGC is its own optional $15 billed to the organization.

  // The card on the organization's WGC subscription; if it has none, the card it added for this add-on.
  const [wgcAccount, ownRow] = await Promise.all([
    prisma.wgcBillingAccount.findUnique({ where: { organizationId } }),
    prisma.aiAddonSubscription.findUnique({ where: { organizationId } }),
  ]);
  const account =
    !church.partnerId && wgcAccount?.status === "ACTIVE" && wgcAccount.billingIdentityId && wgcAccount.billingPaymentInstrumentId
      ? { billingIdentityId: wgcAccount.billingIdentityId, billingPaymentInstrumentId: wgcAccount.billingPaymentInstrumentId }
      : ownRow?.billingIdentityId && ownRow.billingPaymentInstrumentId
        ? { billingIdentityId: ownRow.billingIdentityId, billingPaymentInstrumentId: ownRow.billingPaymentInstrumentId }
        : null;
  if (!account) throw new AiAddonError("Add a card first.");
  // Cancelled but still inside the month already paid for: adding it again now would charge for the same days twice.
  if (ownRow?.status === "CANCELED" && ownRow.accessEndsAt && ownRow.accessEndsAt > new Date()) {
    throw new AiAddonError(`Ask WGC is already paid for until ${ownRow.accessEndsAt.toISOString().slice(0, 10)}. You can add it again after that.`);
  }
  const { merchantId } = await resolveProcessingMerchant(CHARGE_TYPE, organizationId);
  // Free days only for an organization that has never subscribed: a row that was cancelled before is charged at once.
  const trialEndsAt = !ownRow || ownRow.status === "NOT_STARTED" ? new Date(Date.now() + AI_ADDON_TRIAL_DAYS * 86_400_000) : null;

  await prisma.aiAddonSubscription.upsert({
    where: { organizationId },
    create: { organizationId, monthlyAmountCents: AI_ADDON_MONTHLY_CENTS },
    update: {},
  });

  // Claim it in one statement: of two clicks at the same moment only one moves the row, so only one charges.
  const claim = await prisma.aiAddonSubscription.updateMany({
    where: { organizationId, status: { in: ["NOT_STARTED", "CANCELED"] } },
    data: {
      status: "INCOMPLETE",
      monthlyAmountCents: AI_ADDON_MONTHLY_CENTS,
      finixSubscriptionId: null,
      billingIdentityId: account.billingIdentityId,
      billingPaymentInstrumentId: account.billingPaymentInstrumentId,
      termsAcceptedAt: new Date(),
      termsVersion: AI_ADDON_TERMS_VERSION,
      createdByUserId: userId ?? null,
      lastChargeAt: null,
      pastDueAt: null,
      gracePeriodEndsAt: null,
      canceledAt: null,
      accessEndsAt: null,
      trialEndsAt,
    },
  });
  if (claim.count !== 1) return settleExisting(organizationId, merchantId);

  const audit = { organizationId, actorUserId: userId, actorEmail: email, entityType: "AiAddonSubscription" };
  let created: { id?: string; state?: string };
  try {
    created = await finixClient.createSubscription({
      amount: AI_ADDON_MONTHLY_CENTS,
      currency: "USD",
      billing_interval: "MONTHLY",
      linked_to: merchantId,
      linked_type: "MERCHANT",
      buyer_details: { identity_id: account.billingIdentityId, instrument_id: account.billingPaymentInstrumentId },
      subscription_details: {
        collection_method: "BILL_AUTOMATICALLY",
        ...(trialEndsAt ? { trial_details: { interval_type: "DAY" as const, interval_count: AI_ADDON_TRIAL_DAYS } } : {}),
      },
      tags: buildTrustedFinixTags({ organizationId, chargeType: CHARGE_TYPE }),
    });
  } catch (err) {
    const refused = isDefinitiveRefusal(err);
    // Only a clear refusal frees the row. Otherwise Finix may have created it, and trying again could bill twice.
    if (refused) await prisma.aiAddonSubscription.update({ where: { organizationId }, data: { status: "NOT_STARTED" } });
    await logBillingAuditEvent({ ...audit, entityId: organizationId, action: "ai_addon.creation_failed", internalReason: err instanceof Error ? err.message : String(err) });
    throw new AiAddonError(refused ? "Your payment method was declined, so nothing was charged. Update it and try again." : CONFIRMING);
  }
  if (!created?.id || created.state === "CANCELED") {
    await prisma.aiAddonSubscription.update({ where: { organizationId }, data: { status: "NOT_STARTED" } });
    throw new AiAddonError("The subscription could not be started. Nothing was charged.");
  }

  await prisma.aiAddonSubscription.update({ where: { organizationId }, data: { status: "ACTIVE", finixSubscriptionId: created.id } });
  await logBillingAuditEvent({
    ...audit,
    entityId: organizationId,
    action: "ai_addon.subscribed",
    newValue: { monthlyAmountCents: AI_ADDON_MONTHLY_CENTS, termsVersion: AI_ADDON_TERMS_VERSION, trialEndsAt: trialEndsAt?.toISOString() ?? null },
    metadata: { finixSubscriptionId: created.id },
  });
}

/** The row was not free: already subscribed, or an earlier sign-up never got its answer. Never creates anything. */
async function settleExisting(organizationId: string, merchantId: string) {
  const row = await prisma.aiAddonSubscription.findUnique({ where: { organizationId } });
  if (row?.status === "ACTIVE" || row?.status === "PAST_DUE") return;
  if (!row) throw new AiAddonError(CONFIRMING);

  const list = await finixClient.listSubscriptions(merchantId);
  const found = list._embedded.subscriptions.find(
    (s) =>
      s.tags?.wgc_organization_id === organizationId &&
      s.tags?.wgc_charge_type === CHARGE_TYPE &&
      s.state !== "CANCELED" &&
      !row.pastFinixSubscriptionIds.includes(s.id)
  );
  if (found) {
    await prisma.aiAddonSubscription.update({ where: { organizationId }, data: { status: "ACTIVE", finixSubscriptionId: found.id } });
    return;
  }
  if (Date.now() - row.updatedAt.getTime() > RETRY_AFTER_MS) {
    await prisma.aiAddonSubscription.update({ where: { organizationId }, data: { status: "NOT_STARTED" } });
    throw new AiAddonError("Your last sign-up didn't go through and nothing was charged. Please try again.");
  }
  throw new AiAddonError(CONFIRMING);
}

/** Stops future charges and turns the assistant off right away. */
export async function cancelAskAddon({ organizationId, userId, email }: Actor) {
  const row = await prisma.aiAddonSubscription.findUnique({ where: { organizationId } });
  if (!row?.finixSubscriptionId || (row.status !== "ACTIVE" && row.status !== "PAST_DUE")) {
    throw new AiAddonError("There's no active Ask WGC subscription to cancel.");
  }
  // Finix first: if it fails, nothing here changes and the organization can try again.
  await finixClient.cancelSubscription(row.finixSubscriptionId);
  // Keep working until the month already paid for ends: one month after the last successful charge.
  const lastPaid = await prisma.billingCharge.findFirst({
    where: { organizationId, chargeType: "AI_ADDON_SUBSCRIPTION", status: "SUCCEEDED" },
    orderBy: { succeededAt: "desc" },
    select: { succeededAt: true },
  });
  // Cancelled during the free days with nothing paid: it works to the end of the free days, not a month more.
  const inFreeDays = !lastPaid && !row.lastChargeAt && !!row.trialEndsAt && row.trialEndsAt > new Date();
  const paidFrom = lastPaid?.succeededAt ?? row.lastChargeAt ?? row.termsAcceptedAt ?? row.createdAt ?? new Date();
  const accessEndsAt = inFreeDays ? (row.trialEndsAt as Date) : addOneMonth(paidFrom);
  await prisma.aiAddonSubscription.update({
    where: { organizationId },
    data: { status: "CANCELED", canceledAt: new Date(), accessEndsAt, pastFinixSubscriptionIds: { push: row.finixSubscriptionId } },
  });
  await logBillingAuditEvent({
    organizationId,
    actorUserId: userId,
    actorEmail: email,
    entityType: "AiAddonSubscription",
    entityId: organizationId,
    action: "ai_addon.canceled",
    metadata: { finixSubscriptionId: row.finixSubscriptionId, accessEndsAt: accessEndsAt.toISOString() },
  });
}

/**
 * An organization with no card on its WGC subscription adds one for this add-on. The card was tokenized in the
 * browser by Finix, so no card number reaches this server. It is kept on the add-on's own row and only used for
 * the add-on; the organization's WGC subscription billing is not touched. Allowed only while nothing is in flight.
 */
export async function saveAskAddonCard({ organizationId, userId, email, token }: Actor & { token: string }) {
  const church = await prisma.church.findUnique({ where: { id: organizationId }, select: { partnerId: true } });
  if (!church) throw new AiAddonError("Organization not found.");
  const row = await prisma.aiAddonSubscription.findUnique({ where: { organizationId } });
  if (row && row.status !== "NOT_STARTED" && row.status !== "CANCELED") throw new AiAddonError("Ask WGC is already set up for your organization.");

  const identity = await finixClient.createBuyerIdentity({ entity: { email: email ?? undefined } });
  const instrument = await finixClient.createPaymentInstrument({ identity: identity.id, token, type: "TOKEN" });
  if (!instrument?.id) {
    throw new AiAddonError("That card could not be saved. Please check it and try again.");
  }
  const card = { billingIdentityId: identity.id, billingPaymentInstrumentId: instrument.id, cardBrand: instrument.brand ?? null, cardLast4: instrument.last_four ?? null };
  await prisma.aiAddonSubscription.upsert({
    where: { organizationId },
    create: { organizationId, monthlyAmountCents: AI_ADDON_MONTHLY_CENTS, createdByUserId: userId ?? null, ...card },
    update: card,
  });
  await logBillingAuditEvent({
    organizationId,
    actorUserId: userId,
    actorEmail: email,
    entityType: "AiAddonSubscription",
    entityId: organizationId,
    action: "ai_addon.card_added",
    metadata: { brand: card.cardBrand, last4: card.cardLast4 },
  });
}
