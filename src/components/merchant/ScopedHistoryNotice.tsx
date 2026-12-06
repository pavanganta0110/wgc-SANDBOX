import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import type { ResolvedViewScope, ViewScope } from "@/lib/auth/viewScope";
import { getOwnPaymentTransferIds, resolveScopedUserId, SCOPED_HISTORY_LIMIT } from "@/lib/auth/scopes";

/** Says so when a member's history is longer than their lists and totals cover. */
export default async function ScopedHistoryNotice({ auth, viewScope }: { auth: MerchantAuthContext; viewScope: ViewScope | ResolvedViewScope }) {
  const userId = resolveScopedUserId(auth, viewScope);
  if (!userId) return null;
  const ids = await getOwnPaymentTransferIds(auth.churchId, userId);
  // Payments without a processor transaction are left out of the list, so allow for a few.
  if (ids.length < SCOPED_HISTORY_LIMIT - 100) return null;
  return (
    <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
      This view covers the newest {SCOPED_HISTORY_LIMIT.toLocaleString("en-US")} payments of this team member. Older ones are in the exports.
    </p>
  );
}
