import PageHeader from "@/components/merchant/reporting/ui/PageHeader";
import GroupLabel from "@/components/merchant/reporting/ui/GroupLabel";
import KpiTile from "@/components/merchant/reporting/overview/KpiTile";
import Card, { EmptyNote } from "@/components/merchant/reporting/overview/Card";
import Avatar from "@/components/merchant/reporting/ui/Avatar";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/merchant/reporting/ui/buttonStyles";
import ShareBar from "@/components/merchant/reporting/ui/ShareBar";
import EmptyState from "@/components/merchant/reporting/ui/EmptyState";
import Link from "next/link";
import { Plus, Repeat, Link2, DollarSign, TrendingUp, Wallet, CalendarClock, CheckCircle2, PauseCircle, Clock, AlertTriangle, XCircle, Flag, Ban, CreditCard } from "lucide-react";
import { redirect } from "next/navigation";
import { formatCents } from "@/lib/format";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { resolveScopedUserId } from "@/lib/auth/scopes";
import { isAuthError } from "@/lib/auth/errors";
import { formatDateCDT, formatCalendarDateUTC } from "@/lib/formatDateTimeCDT";
import StateBadge from "@/components/merchant/StateBadge";
import ClickableTableRow from "@/components/merchant/ClickableTableRow";
import SubscriptionDrawer from "@/components/merchant/SubscriptionDrawer";
import SubscriptionsFilterBar from "@/components/merchant/SubscriptionsFilterBar";
import Pagination from "@/components/merchant/Pagination";
import { getSubscriptionPermissions } from "@/lib/subscriptions/subscriptionPermissions";
import { loadSubscriptionsList, type SubscriptionsSortKey } from "@/lib/subscriptions/subscriptionsList";
import { loadSubscriptionsAnalytics } from "@/lib/subscriptions/subscriptionsAnalytics";
import { frequencyLabel } from "@/lib/subscriptions/subscriptionStatus";
import { reconcileStaleActiveSubscriptions } from "@/lib/subscriptions/subscriptionReconciliation";
import { getPaymentWording } from "@/lib/settings/paymentWording";
import { getMigratedSubscriptionIds } from "@/lib/migrations/recurringImportRun";

const PAGE_SIZE = 25;

export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<{
    search?: string;
    status?: string;
    frequency?: string;
    minAmount?: string;
    maxAmount?: string;
    hasFailedPayment?: string;
    hasPastDue?: string;
    requiresAttention?: string;
    sort?: string;
    page?: string;
    id?: string;
  }>;
}) {
  const { pw } = await getPaymentWording();
  let auth;
  try {
    auth = await requireMerchantSession();
  } catch (err) {
    if (isAuthError(err)) redirect("/merchant/dashboard");
    throw err;
  }
  const churchId = auth.churchId;
  const permissions = getSubscriptionPermissions(auth.impersonation ? "owner" : auth.rawRole);
  const sp = await searchParams;

  const page = Math.max(1, parseInt(sp.page || "1", 10) || 1);
  const [sortKey, sortDir] = (sp.sort || "createdAt:desc").split(":") as [SubscriptionsSortKey, "asc" | "desc"];

  const viewScope = await resolveViewScope(auth);
  const scopedUserId = resolveScopedUserId(auth, viewScope) ?? undefined;

  // Self-healing fallback for a missed/delayed subscription.updated webhook
  // — see subscriptionReconciliation.ts. Throttled to once per subscription
  // per 5 minutes and bounded to 25 rows, so this stays cheap on repeat
  // views; awaited before the query below so a merchant sees corrected data
  // on this same page load, not the next one.
  await reconcileStaleActiveSubscriptions(churchId);

  const [list, analytics] = await Promise.all([
    loadSubscriptionsList(
      churchId,
      {
        search: sp.search,
        status: sp.status as any,
        frequency: sp.frequency,
        minAmountCents: sp.minAmount ? Math.round(parseFloat(sp.minAmount) * 100) : undefined,
        maxAmountCents: sp.maxAmount ? Math.round(parseFloat(sp.maxAmount) * 100) : undefined,
        hasFailedPayment: sp.hasFailedPayment === "1",
        hasPastDue: sp.hasPastDue === "1",
        requiresAttention: sp.requiresAttention === "1",
        attributedUserId: scopedUserId,
      },
      { key: sortKey, dir: sortDir },
      page,
      PAGE_SIZE,
    ),
    loadSubscriptionsAnalytics(churchId, 30, scopedUserId),
  ]);

  const { rows, totalCount } = list;
  const migratedIds = await getMigratedSubscriptionIds(churchId, rows.map((r) => r.id));
  const pageCount = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const { summary, frequencyMix, attentionList } = analytics;

  return (
    <div>
      <div className="mb-6 space-y-6">
      <PageHeader
        parent={{ label: "Money", href: "/merchant/transactions/payments" }}
        current="Subscriptions"
        title="Subscriptions"
        subtitle={pw("Recurring donation schedules, what they bring in, and which ones need a follow-up.")}
        actions={
          <>
            <Link href="/merchant/subscriptions/setup-links" className={SECONDARY_BUTTON}>
              <Link2 className="h-4 w-4" aria-hidden />
              Setup Links
            </Link>
            {permissions.canCreate && (
              <Link href="/merchant/subscriptions/create" className={PRIMARY_BUTTON}>
                <Plus className="h-4 w-4" aria-hidden />
                Create Subscription
              </Link>
            )}
          </>
        }
      />

      <section aria-label="Recurring value">
        <GroupLabel>Recurring value</GroupLabel>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-12">
          <KpiTile
            size="lg"
            className="col-span-2 lg:col-span-6"
            label="Monthly Recurring Value"
            value={formatCents(summary.monthlyRecurringValueCents)}
            icon={<DollarSign className="h-5 w-5" />}
            hint={`${summary.activeSubscriptions} active`}
          />
          <KpiTile className="lg:col-span-2" label="Annualized" value={formatCents(summary.annualizedRecurringValueCents)} icon={<TrendingUp className="h-4 w-4" />} hint="Recurring value per year" />
          <KpiTile className="lg:col-span-2" label="Lifetime Collected" value={formatCents(summary.lifetimeRecurringCollectedCents)} icon={<Wallet className="h-4 w-4" />} hint="All time" />
          <KpiTile className="col-span-2 lg:col-span-2" label="Upcoming (30 Days)" value={formatCents(summary.upcomingCharges.amountCents)} icon={<CalendarClock className="h-4 w-4" />} hint={`${summary.upcomingCharges.count} charge${summary.upcomingCharges.count === 1 ? "" : "s"}`} />
        </div>
      </section>

      <section aria-label="Status">
        <GroupLabel hint="Select a tile to filter the list">Status</GroupLabel>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <KpiTile label="Active" value={String(summary.activeSubscriptions)} icon={<CheckCircle2 className="h-4 w-4" />} href="/merchant/subscriptions?status=ACTIVE" actionLabel="filter the list" />
          <KpiTile label="Paused" value={String(summary.pausedSubscriptions)} icon={<PauseCircle className="h-4 w-4" />} href="/merchant/subscriptions?status=PAUSED" actionLabel="filter the list" />
          <KpiTile label="Past Due" value={String(summary.pastDueSubscriptions)} icon={<Clock className="h-4 w-4" />} href="/merchant/subscriptions?status=PAST_DUE" actionLabel="filter the list" />
          <KpiTile label="Requiring Attention" value={String(summary.subscriptionsRequiringAttention)} icon={<AlertTriangle className="h-4 w-4" />} href="/merchant/subscriptions?requiresAttention=1" actionLabel="filter the list" />
          <KpiTile label="Canceled" value={String(summary.canceledSubscriptions)} icon={<XCircle className="h-4 w-4" />} href="/merchant/subscriptions?status=CANCELED" actionLabel="filter the list" />
          <KpiTile label="Completed" value={String(summary.completedSubscriptions)} icon={<Flag className="h-4 w-4" />} href="/merchant/subscriptions?status=COMPLETED" actionLabel="filter the list" />
          <KpiTile label="Failed" value={String(summary.failedSubscriptions)} icon={<Ban className="h-4 w-4" />} href="/merchant/subscriptions?status=FAILED" actionLabel="filter the list" />
          <KpiTile label="Failed This Month" value={String(summary.failedThisMonth)} icon={<CreditCard className="h-4 w-4" />} />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card title="Frequency Mix" subtitle="Share of monthly recurring value">
          {frequencyMix.length === 0 ? (
            <EmptyNote title="No data yet" body="No active subscriptions for this period." />
          ) : (
            <ul className="space-y-4">
              {frequencyMix.map((f) => (
                <li key={f.frequency}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-semibold text-slate-800">{f.frequency}</span>
                    <span className="tabular-nums text-slate-500">
                      {f.subscriptionCount} sub{f.subscriptionCount === 1 ? "" : "s"} · <span className="font-semibold text-slate-900">{formatCents(f.monthlyValueCents)}/mo</span>
                    </span>
                  </div>
                  <ShareBar value={f.monthlyValueCents} total={summary.monthlyRecurringValueCents} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Subscriptions Requiring Attention">
          {attentionList.length === 0 ? (
            <EmptyNote title={pw("No recurring donation issues")} body="No subscriptions currently require attention." />
          ) : (
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
              {attentionList.map((a) => (
                <li key={a.subscriptionId}>
                  <Link href={`/merchant/subscriptions/${a.subscriptionId}`} className="flex items-center gap-3 rounded-lg px-2 py-2.5 outline-none hover:bg-indigo-50/60 focus-visible:ring-2 focus-visible:ring-indigo-500">
                    <Avatar name={a.donorName} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-900">{a.donorName}</span>
                      <span className="block text-xs text-rose-700">{a.reasons.join(" · ")}</span>
                    </span>
                    <span className="text-sm font-semibold tabular-nums text-slate-900">{formatCents(a.amountCents)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      </div>

      <SubscriptionsFilterBar exportHref="/api/merchant/subscriptions/export" />

      <div className="flex items-start gap-6">
        <div className="flex-1 min-w-0 wgc-card overflow-x-auto">
          {rows.length === 0 ? (
            <EmptyState icon={<Repeat className="h-5 w-5" />} title="No subscriptions" body={pw("Recurring donation schedules will appear here after they are created.")} />
          ) : (
            <table className="wgc-table min-w-[1500px]">
              <thead>
                <tr>
                  <th>Subscription ID</th>
                  <th>{pw("Donor")}</th>
                  <th className="text-right">Amount</th>
                  <th>Frequency</th>
                  <th className="text-right">Monthly Value</th>
                  <th>Status</th>
                  <th>Next Billing</th>
                  <th>Payment Method</th>
                  <th className="text-right">Failed</th>
                  <th className="text-right">Lifetime Collected</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => {
                  const isSelected = sp.id === s.id;
                  return (
                    <ClickableTableRow key={s.id} id={s.id} className={isSelected ? "bg-indigo-50" : ""}>
                      <td>
                        <span className="text-xs font-mono text-slate-500">{s.finixSubscriptionId.slice(0, 18)}…</span>
                      </td>
                      <td>
                        <div className="flex items-center gap-2.5">
                          <Avatar name={s.donorName} />
                          <div>
                            <p className="font-semibold text-slate-900">
                              {s.donorName}
                              {migratedIds.has(s.id) && <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">Migrated</span>}
                            </p>
                            <p className="text-xs text-slate-500">{s.donorEmail || "—"}</p>
                          </div>
                        </div>
                      </td>
                      <td className="text-right font-semibold text-slate-900">{formatCents(s.amountCents)}</td>
                      <td className="text-slate-600">{frequencyLabel(s.billingInterval)}</td>
                      <td className="text-right text-slate-600">{formatCents(s.monthlyValueCents)}</td>
                      <td><StateBadge state={s.displayStatus} /></td>
                      <td className="text-slate-600 whitespace-nowrap">{s.nextBillingDate ? formatCalendarDateUTC(s.nextBillingDate) : "—"}</td>
                      <td className="text-slate-600">{s.paymentMethod ? `${s.paymentMethod.brand || "Bank"} ••••${s.paymentMethod.last4 || ""}` : "—"}</td>
                      <td className="text-right text-slate-600">{s.failedAttempts > 0 ? <span className="text-red-600 font-semibold">{s.failedAttempts}</span> : "0"}</td>
                      <td className="text-right font-semibold text-slate-900">{formatCents(s.lifetimeCollectedCents)}</td>
                    </ClickableTableRow>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {sp.id && <SubscriptionDrawer subscriptionId={sp.id} churchId={churchId} attributedUserId={scopedUserId} />}
      </div>

      {rows.length > 0 && <div className="mt-4"><Pagination page={page} pageCount={pageCount} total={totalCount} pageSize={PAGE_SIZE} /></div>}
    </div>
  );
}
