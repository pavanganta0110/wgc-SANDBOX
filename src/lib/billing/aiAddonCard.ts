import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/auth/permissions";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { addonGivesAccess } from "@/lib/billing/aiAddon";
import { AI_ADDON_MONTHLY_CENTS, AI_ADDON_TRIAL_DAYS } from "@/lib/billing/aiAddonPlan";

/** What the Ask WGC card shows, for the Billing page and the assistant's own page. */
export async function loadAskAddonCard(auth: MerchantAuthContext) {
  const organizationId = auth.churchId;
  const [row, account, churchRow] = await Promise.all([
    prisma.aiAddonSubscription.findUnique({ where: { organizationId } }),
    prisma.wgcBillingAccount.findUnique({ where: { organizationId } }),
    prisma.church.findUnique({ where: { id: organizationId }, select: { partnerId: true } }),
  ]);
  // A partner-billed organization never uses a WGC subscription card; Ask WGC is paid on a card it adds itself.
  const partner = churchRow?.partnerId ? await prisma.partner.findUnique({ where: { id: churchRow.partnerId }, select: { name: true } }) : null;
  const partnerName = churchRow?.partnerId ? (partner?.name ?? "your software provider") : null;
  const subscribed = row?.status === "ACTIVE" || row?.status === "PAST_DUE";
  const hasPaymentMethod = !partnerName && account?.status === "ACTIVE" && !!account.billingPaymentInstrumentId;
  const ownCard = !hasPaymentMethod && !!row?.billingPaymentInstrumentId ? row : null;
  const endsAt = row?.status === "CANCELED" && row.accessEndsAt && row.accessEndsAt > new Date() ? row.accessEndsAt : null;
  const trialEndsAt = subscribed && !row?.lastChargeAt && row?.trialEndsAt && row.trialEndsAt > new Date() ? row.trialEndsAt : null;
  return {
    // The first sign-up gets free days; a cancelled row or an active one does not.
    trialDays: !row || row.status === "NOT_STARTED" ? AI_ADDON_TRIAL_DAYS : 0,
    // Subscribed and still inside the free days (ISO day of the first charge).
    freeUntil: trialEndsAt ? trialEndsAt.toISOString().slice(0, 10) : null,
    partnerName,
    subscribed,
    // Cancelled, but it works until this date (ISO day).
    cancelledUntil: endsAt ? endsAt.toISOString().slice(0, 10) : null,
    pastDue: row?.status === "PAST_DUE",
    hasAccess: addonGivesAccess(row),
    monthlyCents: subscribed ? row.monthlyAmountCents : AI_ADDON_MONTHLY_CENTS,
    paymentLabel: !hasPaymentMethod
      ? ownCard
        ? ownCard.cardLast4
          ? `${ownCard.cardBrand ?? "card"} ending ${ownCard.cardLast4}`
          : "card on file"
        : null
      : account.cardLast4
        ? `${account.cardBrand ?? "card"} ending ${account.cardLast4}`
        : account.bankLast4
          ? `bank account ending ${account.bankLast4}`
          : "payment method on file",
    // No card anywhere yet: the owner can add one right on the card.
    canAddCard: !auth.impersonation && hasPermission(auth, "canManageSubscription") && !hasPaymentMethod && !ownCard,
    canSubscribe: !auth.impersonation && hasPermission(auth, "canManageSubscription"),
    canCancel: !auth.impersonation && hasPermission(auth, "canCancelSubscription"),
  };
}

export type AskAddonCardData = Awaited<ReturnType<typeof loadAskAddonCard>>;
