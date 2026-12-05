import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { hasPermission } from "@/lib/auth/permissions";
import { canReadOrganizationData } from "@/lib/auth/pageAccess";
import { resolveScopedUserId } from "@/lib/auth/scopes";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { resolveViewAsAuth } from "@/lib/auth/viewAsAccess";

export interface EmailLogAccess {
  canView: boolean;
  canResend: boolean;
  /** Whose records the log is limited to; null means the whole organization. */
  ownerUserId: string | null;
}

/**
 * The single gate for the Email Logs page, list API and resend API. While "viewing as" a teammate,
 * both the viewer and that teammate must be allowed, and the log narrows to the teammate's records.
 * Someone limited to their own records sees only their own, and cannot view as anyone else.
 */
export async function resolveEmailLogAccess(auth: MerchantAuthContext): Promise<EmailLogAccess> {
  const viewAuth = await resolveViewAsAuth(auth);
  const limited = !canReadOrganizationData(auth);
  const canView = hasPermission(auth, "canViewEmailLogs") && hasPermission(viewAuth, "canViewEmailLogs") && !(limited && viewAuth !== auth);
  const canResend = canView && hasPermission(auth, "canResendEmails") && hasPermission(viewAuth, "canResendEmails");
  const ownerUserId = limited ? auth.userId : resolveScopedUserId(auth, await resolveViewScope(auth));
  return { canView, canResend, ownerUserId };
}

/**
 * The rows one team member may see, or null for the whole organization. A row records no owner, so
 * it is matched through the record it is about. Matching on the donor alone would be too wide: a
 * donor can give through several people. Anything not listed here (annual statements, which cover
 * all of a donor's giving; notifications to the organization; campaigns; events) stays hidden.
 */
export async function buildEmailLogScope(churchId: string, ownerUserId: string | null): Promise<Prisma.OrgEmailLogWhereInput | null> {
  if (ownerUserId === null) return null;

  const created = { where: { churchId, createdByUserId: ownerUserId }, select: { id: true } };
  const [payments, externalDonations, setupLinks, invoices, subscriptions] = await Promise.all([
    prisma.payment.findMany({ where: { churchId, attributedUserId: ownerUserId }, select: { id: true, finixTransferId: true } }),
    prisma.externalDonation.findMany(created),
    prisma.subscriptionSetupLink.findMany(created),
    prisma.invoice.findMany(created),
    prisma.finixSubscription.findMany({ where: { churchId, attributedUserId: ownerUserId, donorId: { not: null } }, select: { donorId: true } }),
  ]);

  const paymentIds = payments.map((p) => p.id);
  const transferIds = payments.map((p) => p.finixTransferId).filter((id): id is string => !!id);
  const invoiceIds = invoices.map((i) => i.id);
  const subscriptionDonorIds = [...new Set(subscriptions.map((s) => s.donorId).filter((id): id is string => !!id))];

  const [invoicePayments, orders, refunds, sharedSubscriptions] = await Promise.all([
    invoiceIds.length ? prisma.invoicePayment.findMany({ where: { invoiceId: { in: invoiceIds } }, select: { id: true } }) : [],
    paymentIds.length ? prisma.merchandiseOrder.findMany({ where: { churchId, paymentId: { in: paymentIds } }, select: { id: true } }) : [],
    transferIds.length
      ? prisma.finixRefundOrReversal.findMany({ where: { churchId, finixOriginalTransferId: { in: transferIds } }, select: { finixReversalId: true } })
      : [],
    // A recurring confirmation names only the donor, so it counts only when every recurring gift of theirs is this person's.
    subscriptionDonorIds.length
      ? prisma.finixSubscription.findMany({
          where: { churchId, donorId: { in: subscriptionDonorIds }, OR: [{ attributedUserId: null }, { attributedUserId: { not: ownerUserId } }] },
          select: { donorId: true },
        })
      : [],
  ]);

  const about = (category: string, relatedEntityType: string, ids: string[]): Prisma.OrgEmailLogWhereInput[] =>
    ids.length ? [{ category, relatedEntityType, relatedEntityId: { in: ids } }] : [];
  const shared = new Set(sharedSubscriptions.map((s) => s.donorId));
  const recurringDonorIds = subscriptionDonorIds.filter((id) => !shared.has(id));

  const matches: Prisma.OrgEmailLogWhereInput[] = [
    ...about("DONATION_RECEIPT", "Payment", paymentIds),
    ...about("EXTERNAL_DONATION_RECEIPT", "ExternalDonation", externalDonations.map((d) => d.id)),
    ...about("SUBSCRIPTION_SETUP_LINK", "SubscriptionSetupLink", setupLinks.map((l) => l.id)),
    ...about("INVOICE", "Invoice", invoiceIds),
    ...about("INVOICE", "InvoicePayment", invoicePayments.map((p) => p.id)),
    ...about("MERCHANDISE_ORDER", "MerchandiseOrder", orders.map((o) => o.id)),
    ...about("OTHER", "Refund", refunds.map((r) => r.finixReversalId)),
    ...(recurringDonorIds.length ? [{ category: "RECURRING_CONFIRMATION", donorId: { in: recurringDonorIds } }] : []),
  ];
  return matches.length ? { OR: matches } : { id: "__no_match__" };
}
