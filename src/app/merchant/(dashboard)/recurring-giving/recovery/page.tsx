import { Clock, CreditCard, CheckCircle2, TrendingUp } from "lucide-react";
import PageHeader from "@/components/merchant/reporting/ui/PageHeader";
import KpiTile from "@/components/merchant/reporting/overview/KpiTile";
import Link from "next/link";
import { redirect } from "next/navigation";
import { formatCents } from "@/lib/format";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { isAuthError } from "@/lib/auth/errors";
import { getSubscriptionPermissions } from "@/lib/subscriptions/subscriptionPermissions";
import { loadRecurringDonorsAnalytics } from "@/lib/subscriptions/recurringDonorsAnalytics";
import { loadRecoveryAnalytics } from "@/lib/subscriptions/recoveryAnalytics";
import { getPaymentWording } from "@/lib/settings/paymentWording";
import { canReadOrganizationDataAsViewed } from "@/lib/auth/pageAccess";

const ACTION_LABELS: Record<string, string> = {
  UPDATE_LINK_SENT: "Payment update link sent",
  UPDATE_LINK_SEND_FAILED: "Payment update link failed to send",
  SKIPPED_NO_DONOR_EMAIL: "Skipped — no donor email on file",
  SKIPPED_NOT_ACTIVE_OR_PAST_DUE: "Skipped — subscription not active/past-due",
  SKIPPED_RECENTLY_SENT: "Skipped — already reached out recently",
};

export default async function RecurringGivingRecoveryPage() {
  const { pw } = await getPaymentWording();
  let auth;
  try {
    auth = await requireMerchantSession();
  } catch (err) {
    if (isAuthError(err)) redirect("/merchant/login");
    throw err;
  }
  const permissions = getSubscriptionPermissions(auth.impersonation ? "owner" : auth.rawRole);
  // Recovery analytics cover every recurring donor in the organization.
  if (!permissions.canView || (!auth.impersonation && (auth.rawRole === "fundraiser" || auth.rawRole === "viewer")) || !(await canReadOrganizationDataAsViewed(auth))) {
    redirect("/merchant/dashboard");
  }

  const [donorAnalytics, recovery] = await Promise.all([loadRecurringDonorsAnalytics(auth.churchId), loadRecoveryAnalytics(auth.churchId)]);

  return (
    <div>
      <div className="mb-6">
        <PageHeader
          parent={{ label: pw("Recurring Donors"), href: "/merchant/recurring-donors" }}
          current="Recovery"
          title={pw("Recurring Giving Recovery")}
          subtitle={pw("Every failed recurring charge automatically gets the donor a secure payment-update link — this is where you track whether it worked.")}
        />
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiTile label={pw("Past-Due Donors")} value={String(donorAnalytics.summary.pastDueRecurringDonors)} icon={<Clock className="h-4 w-4" />} />
        <KpiTile label="Failed Payments (30d)" value={String(recovery.failedPaymentCount)} icon={<CreditCard className="h-4 w-4" />} />
        <KpiTile label="Recovered" value={String(recovery.recoveredSubscriptionCount)} icon={<CheckCircle2 className="h-4 w-4" />} hint={`of ${recovery.failedSubscriptionCount} failing subscriptions`} />
        <KpiTile label="Recovery Rate (30d)" value={`${recovery.recoveryRatePct}%`} icon={<TrendingUp className="h-4 w-4" />} />
      </div>

      <div className="wgc-card overflow-hidden mb-6">
        <div className="px-4 py-3 border-b border-slate-100">
          <h3 className="text-sm font-bold text-slate-900">Needs Attention</h3>
        </div>
        {donorAnalytics.attentionList.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">{pw("No recurring donors currently require attention.")}</p>
        ) : (
          <div className="overflow-x-auto">
          <table className="wgc-table">
            <thead>
              <tr>
                <th>{pw("Donor")}</th>
                <th>Reason</th>
                <th>Monthly Value</th>
                <th>Recommended Action</th>
              </tr>
            </thead>
            <tbody>
              {donorAnalytics.attentionList.map((a) => (
                <tr key={a.donorId} className="hover:bg-slate-50">
                  <td>
                    <Link href={`/merchant/recurring-donors?id=${a.donorId}`} className="font-semibold text-slate-900 hover:text-indigo-700 hover:underline">
                      {a.donorName}
                    </Link>
                  </td>
                  <td className="text-slate-500">{a.reasons.join(", ")}</td>
                  <td className="text-slate-500">{formatCents(a.monthlyValueCents)}</td>
                  <td className="text-slate-500">{a.recommendedAction}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>

      <div className="wgc-card overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100">
          <h3 className="text-sm font-bold text-slate-900">Recent Recovery Activity</h3>
        </div>
        {recovery.recentAttempts.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">No recovery activity in the last 30 days.</p>
        ) : (
          <div className="overflow-x-auto">
          <table className="wgc-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Subscription</th>
                <th>Outcome</th>
              </tr>
            </thead>
            <tbody>
              {recovery.recentAttempts.map((a) => (
                <tr key={a.id}>
                  <td className="text-slate-500">{new Date(a.createdAt).toLocaleString()}</td>
                  <td className="font-mono text-xs text-slate-500">{a.finixSubscriptionId}</td>
                  <td className="text-slate-700">{ACTION_LABELS[a.action] ?? a.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </div>
  );
}
