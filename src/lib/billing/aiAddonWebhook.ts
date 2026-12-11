import { prisma } from "@/lib/prisma";
import { buildIdempotencyKey } from "@/lib/billing/paymentRouting";
import { logBillingAuditEvent } from "@/lib/billing/billingAudit";

/**
 * The monthly Ask WGC charge succeeding or failing. Matched only by the Finix subscription id we saved.
 * Records what happened; never creates or retries a charge. Returns false when the event is not ours.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped Finix webhook payload
export async function handleAiAddonWebhookEvent(data: any): Promise<boolean> {
  const finixSubscriptionId: string | undefined = data?.tags?.subscription_id || data?.subscription || data?.subscription_id;
  if (!finixSubscriptionId) return false;

  const row = await prisma.aiAddonSubscription.findFirst({
    where: { OR: [{ finixSubscriptionId }, { pastFinixSubscriptionIds: { has: finixSubscriptionId } }] },
  });
  if (!row) return false;

  const state = String(data?.state || "").toUpperCase();
  if (state !== "SUCCEEDED" && state !== "FAILED") return true;
  const succeeded = state === "SUCCEEDED";

  const finixTransferId: string | undefined = data?.id;
  const amountCents: number = data?.amount ?? row.monthlyAmountCents;
  const billingPeriod = new Date().toISOString().slice(0, 7);
  const idempotencyKey = buildIdempotencyKey(row.organizationId, "AI_ADDON_SUBSCRIPTION", `${finixTransferId || billingPeriod}:${state}`);
  if (await prisma.billingCharge.findUnique({ where: { idempotencyKey } })) return true;

  await prisma.billingCharge.create({
    data: {
      organizationId: row.organizationId,
      chargeType: "AI_ADDON_SUBSCRIPTION",
      billingPeriod,
      amountCents,
      currency: row.currency,
      finixTransferId: finixTransferId ?? null,
      finixSubscriptionId,
      idempotencyKey,
      status: state,
      succeededAt: succeeded ? new Date() : null,
      failedAt: succeeded ? null : new Date(),
    },
  });

  // A late event for a cancelled subscription is recorded above but must not switch the add-on back on.
  if (row.finixSubscriptionId !== finixSubscriptionId || row.status === "CANCELED") return true;

  const graceDays = Number(process.env.WGC_BILLING_GRACE_PERIOD_DAYS || 14);
  await prisma.aiAddonSubscription.update({
    where: { id: row.id },
    data: succeeded
      ? { status: "ACTIVE", lastChargeAt: new Date(), pastDueAt: null, gracePeriodEndsAt: null }
      : { status: "PAST_DUE", pastDueAt: new Date(), gracePeriodEndsAt: new Date(Date.now() + graceDays * 86_400_000) },
  });
  await logBillingAuditEvent({
    organizationId: row.organizationId,
    entityType: "AiAddonSubscription",
    entityId: row.id,
    action: succeeded ? "ai_addon.charge_succeeded" : "ai_addon.past_due",
    metadata: { finixTransferId, amountCents },
  });
  return true;
}
