import { prisma } from "@/lib/prisma";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { hasPermission } from "@/lib/auth/permissions";
import { ownViewScope } from "@/lib/auth/pageAccess";
import { buildTransferRecordScope, resolveScopedUserId } from "@/lib/auth/scopes";
import { resolveViewScope } from "@/lib/auth/viewScope";

/**
 * Whether to offer the refund action on a payment: the same who-may-refund-what rules the refund API
 * enforces (permission, not viewing as a teammate, and a payment within the signed-in user's own
 * access). The API remains the authority; reauthentication is handled when the refund is submitted.
 */
export async function canOfferRefund(auth: MerchantAuthContext, transferId: string): Promise<boolean> {
  if (!hasPermission(auth, "canIssueRefunds")) return false;
  if ((await resolveViewScope(auth)).isViewingAsOther) return false;
  const recordScope = await buildTransferRecordScope(auth.churchId, resolveScopedUserId(auth, ownViewScope(auth)));
  const transfer = await prisma.finixTransfer.findFirst({
    where: { AND: [{ finixTransferId: transferId, churchId: auth.churchId }, recordScope] },
    select: { id: true },
  });
  return Boolean(transfer);
}
