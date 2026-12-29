import PageHeader from "@/components/merchant/reporting/ui/PageHeader";
import GroupLabel from "@/components/merchant/reporting/ui/GroupLabel";
import KpiTile from "@/components/merchant/reporting/overview/KpiTile";
import Card, { EmptyNote } from "@/components/merchant/reporting/overview/Card";
import Avatar from "@/components/merchant/reporting/ui/Avatar";
import { SECONDARY_BUTTON } from "@/components/merchant/reporting/ui/buttonStyles";
import ShareBar from "@/components/merchant/reporting/ui/ShareBar";
import EmptyState from "@/components/merchant/reporting/ui/EmptyState";
import Link from "next/link";
import { Users, Send, DollarSign, TrendingUp, Wallet, UserPlus, PauseCircle, Clock, XCircle, AlertTriangle, CalendarClock, CalendarDays, CreditCard, Unlink } from "lucide-react";
import { redirect } from "next/navigation";
import { formatCents } from "@/lib/format";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { canExportDonorRecords } from "@/lib/auth/permissions";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { resolveScopedUserId } from "@/lib/auth/scopes";
import { isAuthError } from "@/lib/auth/errors";
import { formatDateCDT, formatCalendarDateUTC } from "@/lib/formatDateTimeCDT";
import StateBadge from "@/components/merchant/StateBadge";
import ClickableTableRow from "@/components/merchant/ClickableTableRow";
import RecurringDonorDrawer from "@/components/merchant/RecurringDonorDrawer";
import RecurringDonorsFilterBar from "@/components/merchant/RecurringDonorsFilterBar";
import Pagination from "@/components/merchant/Pagination";
import { loadRecurringDonorsList, type RecurringDonorsSortKey } from "@/lib/subscriptions/recurringDonorsList";
import { reconcileStaleActiveSubscriptions } from "@/lib/subscriptions/subscriptionReconciliation";
import { loadRecurringDonorsAnalytics } from "@/lib/subscriptions/recurringDonorsAnalytics";
import { frequencyLabel } from "@/lib/subscriptions/subscriptionStatus";
import { getPaymentWording } from "@/lib/settings/paymentWording";

const PAGE_SIZE = 25;

export default async function RecurringDonorsPage({
  searchParams,
}: {
  searchParams: Promise<{
    search?: string;
    status?: string;
    frequency?: string;
    minMonthly?: string;
    maxMonthly?: string;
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
    if (isAuthError(err)) redirect("/merchant/login");
    throw err;
  }
  const churchId = auth.churchId;
  const sp = await searchParams;

  const page = Math.max(1, parseInt(sp.page || "1", 10) || 1);
  const [sortKey, sortDir] = (sp.sort || "monthlyValue:desc").split(":") as [RecurringDonorsSortKey, "asc" | "desc"];

  const viewScope = await resolveViewScope(auth);
  const scopedUserId = resolveScopedUserId(auth, viewScope) ?? undefined;

  // Self-healing fallback for a missed/delayed subscription.updated webhook
  // — see subscriptionReconciliation.ts. Throttled to once per subscription
  // per 5 minutes and bounded to 25 rows, so this stays cheap on repeat
  // views; awaited before the query below so a merchant sees corrected data
  // on this same page load, not the next one.
  await reconcileStaleActiveSubscriptions(churchId);

  const [list, analytics] = await Promise.all([
    loadRecurringDonorsList(
      churchId,
      {
        search: sp.search,
        status: sp.status,
        frequency: sp.frequency,
        minMonthlyValueCents: sp.minMonthly ? Math.round(parseFloat(sp.minMonthly) * 100) : undefined,
        maxMonthlyValueCents: sp.maxMonthly ? Math.round(parseFloat(sp.maxMonthly) * 100) : undefined,
        hasFailedPayment: sp.hasFailedPayment === "1",
        hasPastDue: sp.hasPastDue === "1",
        requiresAttention: sp.requiresAttention === "1",
        attributedUserId: scopedUserId,
      },
      { key: sortKey, dir: sortDir },
      page,
      PAGE_SIZE,
    ),
    loadRecurringDonorsAnalytics(churchId, 30, scopedUserId),
  ]);

  const { rows, totalCount } = list;
  const pageCount = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const { summary, frequencyMix, attentionList } = analytics;

  return (
    <div>
      <div className="mb-6 space-y-6">
      <PageHeader
        parent={{ label: "Money", href: "/merchant/transactions/payments" }}
        current={pw("Recurring Donors")}
        title={pw("Recurring Donors")}
        subtitle={pw("Who gives on a schedule, what it adds up to, and who needs a follow-up.")}
        actions={
          <Link href="/merchant/giving-links" className={SECONDARY_BUTTON}>
            <Send className="h-4 w-4" aria-hidden />
            {pw("Send Giving Link")}
          </Link>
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
            hint={`${summary.activeRecurringDonors} ${pw("Active Recurring Donors").toLowerCase()}`}
          />
          <KpiTile className="lg:col-span-3" label="Annualized" value={formatCents(summary.annualizedRecurringValueCents)} icon={<TrendingUp className="h-4 w-4" />} hint="Recurring value per year" />
          <KpiTile className="lg:col-span-3" label={pw("Lifetime Recurring Donations")} value={formatCents(summary.lifetimeRecurringDonatedCents)} icon={<Wallet className="h-4 w-4" />} hint="All time" />
        </div>
      </section>

      <section aria-label={pw("Donors")}>
        <GroupLabel>{pw("Donors")}</GroupLabel>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <KpiTile label={pw("Active Recurring Donors")} value={String(summary.activeRecurringDonors)} icon={<Users className="h-4 w-4" />} />
          <KpiTile label={pw("New Recurring Donors")} value={String(summary.newRecurringDonors)} icon={<UserPlus className="h-4 w-4" />} hint="Last 30 days" />
          <KpiTile label={pw("Paused Recurring Donors")} value={String(summary.pausedRecurringDonors)} icon={<PauseCircle className="h-4 w-4" />} />
          <KpiTile label={pw("Past-Due Recurring Donors")} value={String(summary.pastDueRecurringDonors)} icon={<Clock className="h-4 w-4" />} />
          <KpiTile label={pw("Canceled Recurring Donors")} value={String(summary.canceledRecurringDonors)} icon={<XCircle className="h-4 w-4" />} />
          <KpiTile label={pw("Donors Requiring Attention")} value={String(summary.donorsRequiringAttention)} icon={<AlertTriangle className="h-4 w-4" />} href="/merchant/recurring-donors?requiresAttention=1" actionLabel="filter the list" />
        </div>
      </section>

      <section aria-label="Charges">
        <GroupLabel>Charges</GroupLabel>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <KpiTile label="Upcoming (7 Days)" value={formatCents(summary.upcomingCharges7Days.amountCents)} icon={<CalendarClock className="h-4 w-4" />} hint={`${summary.upcomingCharges7Days.count} charge${summary.upcomingCharges7Days.count === 1 ? "" : "s"}`} />
          <KpiTile label="Upcoming (30 Days)" value={formatCents(summary.upcomingCharges30Days.amountCents)} icon={<CalendarDays className="h-4 w-4" />} hint={`${summary.upcomingCharges30Days.count} charge${summary.upcomingCharges30Days.count === 1 ? "" : "s"}`} />
          <KpiTile label="Failed Recurring Payments" value={String(summary.failedRecurringPayments)} icon={<CreditCard className="h-4 w-4" />} />
          {summary.unlinkedActiveSubscriptions > 0 && (
            <KpiTile label="Unlinked Subscriptions" value={String(summary.unlinkedActiveSubscriptions)} icon={<Unlink className="h-4 w-4" />} hint="Active subscriptions needing donor matching" />
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card title="Frequency Mix" subtitle="Share of monthly recurring value">
          {frequencyMix.length === 0 ? (
            <EmptyNote title="No data yet" body={pw("No active recurring donations for this period.")} />
          ) : (
            <ul className="space-y-4">
              {frequencyMix.map((f) => {
                // Real active subscriptions must never be represented as
                // "0 donors" without explanation — if none of this
                // frequency's subscriptions resolved to a donor, say so
                // explicitly instead of implying nothing exists.
                const allUnlinked = f.donorCount === 0 && f.subscriptionCount > 0;
                return (
                  <li key={f.frequency}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="font-semibold text-slate-800">{f.frequency}</span>
                      <span className="text-right tabular-nums text-slate-500">
                        {allUnlinked ? "0 linked donors" : `${f.donorCount} donor${f.donorCount === 1 ? "" : "s"}`} · {f.subscriptionCount} sub
                        {f.subscriptionCount === 1 ? "" : "s"} · <span className="font-semibold text-slate-900">{formatCents(f.monthlyValueCents)}/mo</span>
                      </span>
                    </div>
                    <ShareBar value={f.monthlyValueCents} total={summary.monthlyRecurringValueCents} />
                    {allUnlinked && (
                      <p className="mt-1 text-right text-xs text-amber-700">
                        {f.subscriptionCount} subscription{f.subscriptionCount === 1 ? "" : "s"} need{f.subscriptionCount === 1 ? "s" : ""} {pw("donor matching")}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title={pw("Donors Requiring Attention")}>
          {attentionList.length === 0 ? (
            <EmptyNote title={pw("No recurring donation issues")} body={pw("No recurring donors currently require attention.")} />
          ) : (
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
              {attentionList.map((a) => (
                <li key={a.donorId}>
                  <Link href={`/merchant/recurring-donors/${a.donorId}`} className="flex items-center gap-3 rounded-lg px-2 py-2.5 outline-none hover:bg-indigo-50/60 focus-visible:ring-2 focus-visible:ring-indigo-500">
                    <Avatar name={a.donorName} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-900">{a.donorName}</span>
                      <span className="block text-xs text-rose-700">{a.reasons.join(" · ")}</span>
                    </span>
                    <span className="text-right text-xs font-semibold text-indigo-700">{a.recommendedAction}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      </div>

      <RecurringDonorsFilterBar exportHref={canExportDonorRecords(auth) ? "/api/merchant/recurring-donors/export" : undefined} />

      <div className="flex items-start gap-6">
        <div className="flex-1 min-w-0 wgc-card overflow-x-auto">
          {rows.length === 0 ? (
            <EmptyState icon={<Users className="h-5 w-5" />} title={summary.unlinkedActiveSubscriptions > 0 ? pw("Some subscriptions need donor matching") : "No recurring subscriptions yet"} body={
                summary.unlinkedActiveSubscriptions > 0
                  ? `${summary.unlinkedActiveSubscriptions} active subscription${summary.unlinkedActiveSubscriptions === 1 ? "" : "s"} ${pw("could not be resolved to a donor yet — check the Subscriptions page to review or manually match them.")}`
                  : pw("Donors with recurring donation schedules will appear here.")
              } />
          ) : (
            <table className="wgc-table min-w-[1400px]">
              <thead>
                <tr>
                  <th>{pw("Donor")}</th>
                  <th>Contact</th>
                  <th>Recurring Status</th>
                  <th className="text-right">Monthly Value</th>
                  <th className="text-right">Annualized Value</th>
                  <th className="text-right">Active Subs</th>
                  <th className="text-right">Total Subs</th>
                  <th>Frequencies</th>
                  <th>Next Billing</th>
                  <th>Last Payment</th>
                  <th className="text-right">Failed</th>
                  <th className="text-right">{pw("Lifetime Donated")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => {
                  const isSelected = sp.id === d.donorId;
                  return (
                    <ClickableTableRow key={d.donorId} id={d.donorId} className={isSelected ? "bg-indigo-50" : ""}>
                      <td>
                        <div className="flex items-center gap-2">
                          <Avatar name={d.donorName} />
                          <div>
                            <p className="font-semibold text-slate-800">{d.donorName}</p>
                            {d.requiresAttention && <span className="text-xs text-red-600">At Risk</span>}
                          </div>
                        </div>
                      </td>
                      <td className="text-slate-600">
                        <p>{d.donorEmail || "—"}</p>
                        <p className="text-xs text-slate-400">{d.donorPhone || "—"}</p>
                      </td>
                      <td><StateBadge state={d.overallStatus} /></td>
                      <td className="text-right font-semibold text-slate-900">{formatCents(d.monthlyValueCents)}</td>
                      <td className="text-right text-slate-600">{formatCents(d.annualizedValueCents)}</td>
                      <td className="text-right text-slate-600">{d.activeSubscriptionCount}</td>
                      <td className="text-right text-slate-600">{d.totalSubscriptionCount}</td>
                      <td className="text-slate-600">
                        {d.frequencies.length === 0 ? "—" : `${frequencyLabel(d.frequencies[0])}${d.frequencies.length > 1 ? ` +${d.frequencies.length - 1} more` : ""}`}
                      </td>
                      <td className="text-slate-600 whitespace-nowrap">{d.nextBillingDate ? formatCalendarDateUTC(d.nextBillingDate) : "—"}</td>
                      <td className="text-slate-600 whitespace-nowrap">
                        {d.lastSuccessfulPayment ? `${formatCents(d.lastSuccessfulPayment.amountCents)} · ${formatDateCDT(d.lastSuccessfulPayment.date)}` : "—"}
                      </td>
                      <td className="text-right text-slate-600">{d.failedPaymentCount > 0 ? <span className="text-red-600 font-semibold">{d.failedPaymentCount}</span> : "0"}</td>
                      <td className="text-right font-semibold text-slate-900">{formatCents(d.lifetimeRecurringDonatedCents)}</td>
                    </ClickableTableRow>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {sp.id && <RecurringDonorDrawer donorId={sp.id} churchId={churchId} attributedUserId={scopedUserId} />}
      </div>

      {rows.length > 0 && <div className="mt-4"><Pagination page={page} pageCount={pageCount} total={totalCount} pageSize={PAGE_SIZE} /></div>}
    </div>
  );
}
