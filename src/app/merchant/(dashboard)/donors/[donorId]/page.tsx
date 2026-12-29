import { Suspense } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, AlertTriangle, FileText } from "lucide-react";
import { formatCents } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { loadStudentsSupportedByDonor } from "@/lib/students/ledger";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { resolveScopedDonorIds, resolveScopedUserId } from "@/lib/auth/scopes";
import { canExportDonorRecords, hasPermission } from "@/lib/auth/permissions";
import DonorAddressCard from "@/components/merchant/DonorAddressCard";
import CopyableIdBadge from "@/components/merchant/CopyableIdBadge";
import StateBadge from "@/components/merchant/StateBadge";
import { Row } from "@/components/merchant/detail/DetailDrawerPrimitives";
import { formatDateTimeCDT as formatDateTime, formatDateCDT, formatCalendarDateUTC } from "@/lib/formatDateTimeCDT";
import { titleCaseFromSnake as titleCase } from "@/lib/finix/displayFormatters";
import { formatPersonName } from "@/lib/formatPersonName";
import { computeRefundStatus, resolveDisplayStatus } from "@/lib/finix/refundStatus";
import { loadDonorDetail } from "@/lib/donors/donorDetail";
import { loadDonationTrend } from "@/lib/donors/donorAnalytics";
import { loadDonorFundBreakdown, loadDonorPaymentMethodMix } from "@/lib/donors/donorBreakdowns";
import { DONOR_DISPLAY_STATUS_LABELS } from "@/lib/donors/donorStatus";
import { getDonorPermissions } from "@/lib/donors/donorPermissions";
import {
  loadDonorInstrumentIds,
  loadDonorDonationsTab,
  loadDonorRecurringTab,
  loadDonorGivingLinksTab,
  loadDonorRefundsTab,
  loadDonorBankReturnsTab,
  loadDonorDisputesTab,
  loadDonorActivityTab,
  loadDonorExternalDonationsTab,
} from "@/lib/donors/donorTabs";
import { EXTERNAL_PAYMENT_METHOD_LABELS, receiptStatusLabel, type ExternalPaymentMethod } from "@/lib/donations/externalDonationTypes";
import DonorNotesList from "@/components/merchant/DonorNotesList";
import DonorRowActions from "@/components/merchant/DonorRowActions";
import EditDonorButton from "@/components/merchant/EditDonorButton";
import DuplicateDonorsCard from "@/components/merchant/DuplicateDonorsCard";
import DonorStatementsPanel from "@/components/merchant/DonorStatementsPanel";
import SendGivingLinkButton from "@/components/merchant/SendGivingLinkButton";
import DonationTrendChart from "@/components/merchant/DonationTrendChart";
import Pagination from "@/components/merchant/Pagination";
import { getPaymentWording } from "@/lib/settings/paymentWording";

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "donations", label: "WGC Donations" },
  { key: "external", label: "External Donations" },
  { key: "recurring", label: "Recurring Donations" },
  { key: "payment-methods", label: "Payment Methods" },
  { key: "giving-links", label: "Giving Links" },
  { key: "refunds", label: "Refunds" },
  { key: "bank-returns", label: "Bank Returns" },
  { key: "disputes", label: "Disputes" },
  { key: "notes", label: "Notes" },
  { key: "activity", label: "Activity" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

const DONATIONS_PAGE_SIZE = 25;

export default async function DonorProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ donorId: string }>;
  searchParams: Promise<{ tab?: string; page?: string; edit?: string }>;
}) {
  const { pw } = await getPaymentWording();
  const auth = await requireMerchantSession();
  const churchId = auth.churchId;
  const permissions = getDonorPermissions(auth.impersonation ? "owner" : auth.rawRole);
  const { donorId } = await params;
  const sp = await searchParams;
  const tab: TabKey = (TABS.find((t) => t.key === sp.tab)?.key ?? "overview") as TabKey;

  // Team-access Checkpoint 4A/4B: a user-scoped view denies detail access
  // entirely when the donor has no payment/subscription attributed to that
  // user (donorNotFound), AND — fixed in 4B — every history tab below is
  // now filtered to just that user's attributed activity via scopedUserId,
  // not the donor's full organization-wide history.
  const viewScope = await resolveViewScope(auth);
  const scopedDonorIds = await resolveScopedDonorIds(auth, viewScope);
  const donorNotFound = scopedDonorIds !== null && !scopedDonorIds.includes(donorId);
  const scopedUserId = resolveScopedUserId(auth, viewScope) ?? undefined;

  const detail = donorNotFound ? null : await loadDonorDetail(donorId, churchId, scopedUserId);

  if (!detail) {
    return (
      <div>
        <Link href="/merchant/donors" className="text-sm text-blue-600 hover:underline flex items-center gap-1 mb-4">
          <ArrowLeft className="w-4 h-4" /> {pw("All Donors")}
        </Link>
        <p className="text-sm text-slate-500">{pw("This donor could not be found.")}</p>
      </div>
    );
  }

  const { donor, instruments, aggregates, status, needsAttentionReasons, notes } = detail;
  const instrumentIds = instruments.map((i) => i.finixPaymentInstrumentId);

  const tabLink = (key: TabKey) => `/merchant/donors/${donorId}?tab=${key}`;

  return (
    <div>
      <Link href="/merchant/donors" className="text-sm text-blue-600 hover:underline flex items-center gap-1 mb-4">
        <ArrowLeft className="w-4 h-4" /> {pw("All Donors")}
      </Link>

      {/* Summary */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 mb-6">
        <div className="flex items-center justify-between text-xs text-slate-500 mb-3">
          <span>{pw("Donor ·")} {formatDateTime(donor.createdAt)}</span>
          <CopyableIdBadge id={donor.id} />
        </div>
        <div className="flex items-center justify-between mb-3">
          <h1 className="text-2xl font-bold text-slate-900">
            {donor.anonymousPreference ? pw("Anonymous Donor") : formatPersonName(donor.name)}
          </h1>
          <StateBadge state={status} />
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm mb-3">
          <div>
            <p className="text-xs text-slate-500">{pw("Total Donated")}</p>
            <p className="font-bold text-slate-900">{formatCents(aggregates.totalDonatedCents)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">WGC Processed</p>
            <p className="font-bold text-slate-900">{formatCents(aggregates.totalDonatedCents - aggregates.externalDonatedCents)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">{pw("External Donations")}</p>
            <p className="font-bold text-slate-900">{formatCents(aggregates.externalDonatedCents)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">{pw("Net Donated")}</p>
            <p className="font-bold text-slate-900">{formatCents(aggregates.netDonatedCents)}</p>
          </div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm mb-4">
          <div>
            <p className="text-xs text-slate-500">{pw("Donation Count")}</p>
            <p className="font-bold text-slate-900">{aggregates.donationCount}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">{pw("Average Donation")}</p>
            <p className="font-bold text-slate-900">{formatCents(aggregates.averageDonationCents)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Active Recurring</p>
            <p className="font-bold text-slate-900">{aggregates.activeSubscriptionCount}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">{pw("Last Donation")}</p>
            <p className="font-bold text-slate-900">{aggregates.lastDonationAt ? formatDateCDT(aggregates.lastDonationAt) : "—"}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {permissions.canEdit && (
            <EditDonorButton
              donorId={donor.id}
              initialValues={{
                name: donor.name || "",
                email: donor.email || "",
                phone: donor.phone || "",
                addressLine1: donor.addressLine1 || "",
                addressLine2: donor.addressLine2 || "",
                city: donor.city || "",
                state: donor.state || "",
                postalCode: donor.postalCode || "",
                country: donor.country || "",
                companyName: donor.companyName || "",
                anonymousPreference: donor.anonymousPreference,
              }}
              autoOpen={sp.edit === "1"}
            />
          )}
          {permissions.canSendStatements && donor.email && <SendGivingLinkButton donorEmail={donor.email} />}
          {hasPermission(auth, "canCreateInvoices") && (
            <Link
              href={`/merchant/invoices/new?donorId=${donor.id}`}
              className="flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <FileText className="w-4 h-4" /> Send Invoice
            </Link>
          )}
          {canExportDonorRecords(auth) && (
            <a
              href={`/api/merchant/donors/export?donorId=${donor.id}`}
              className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              {pw("Export Donor")}
            </a>
          )}
          <DonorRowActions
            donorId={donor.id}
            isArchived={Boolean(donor.archivedAt)}
            canArchive={permissions.canArchive}
            canRestore={permissions.canRestore}
            canExport={false}
            canInvite={permissions.canSendStatements}
          />
        </div>
      </div>

      {needsAttentionReasons.length > 0 && (
        <div className="mb-6 px-5 py-3 rounded-2xl bg-amber-50 border border-amber-100 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <p className="text-sm text-amber-800">{needsAttentionReasons.join(" · ")}</p>
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 mb-6 border-b border-slate-100 overflow-x-auto">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={tabLink(t.key)}
            className={`px-4 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px ${
              tab === t.key ? "border-slate-900 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {tab === "overview" && (
        <OverviewTab
          churchId={churchId}
          donor={donor}
          aggregates={aggregates}
          instruments={instruments}
          notes={notes}
          canAddNote={permissions.canAddNote}
          canMerge={permissions.canMerge}
          canGenerateStatements={permissions.canGenerateStatements}
          wholeOrganization={!scopedUserId}
          canSendStatements={permissions.canSendStatements}
          canViewDonorAddress={hasPermission(auth, "canViewDonorAddress")}
          canEditDonorAddress={hasPermission(auth, "canEditDonorAddress")}
          canConfirmDonorAddress={hasPermission(auth, "canConfirmDonorAddress")}
        />
      )}
      {tab === "donations" && (
        <DonationsTab instrumentIds={instrumentIds} churchId={churchId} page={Math.max(1, parseInt(sp.page || "1", 10) || 1)} scopedUserId={scopedUserId} />
      )}
      {tab === "external" && <ExternalDonationsTab donorId={donor.id} churchId={churchId} scopedUserId={scopedUserId} />}
      {tab === "recurring" && <RecurringTab donorId={donorId} churchId={churchId} scopedUserId={scopedUserId} />}
      {tab === "payment-methods" && <PaymentMethodsTab instruments={instruments} instrumentIds={instrumentIds} churchId={churchId} />}
      {tab === "giving-links" && <GivingLinksTab instrumentIds={instrumentIds} churchId={churchId} scopedUserId={scopedUserId} />}
      {tab === "refunds" && <RefundsTab instrumentIds={instrumentIds} churchId={churchId} scopedUserId={scopedUserId} />}
      {tab === "bank-returns" && <BankReturnsTab instrumentIds={instrumentIds} churchId={churchId} scopedUserId={scopedUserId} />}
      {tab === "disputes" && <DisputesTab instrumentIds={instrumentIds} churchId={churchId} scopedUserId={scopedUserId} />}
      {tab === "notes" && (
        <Card title="Internal Notes">
          <DonorNotesList donorId={donor.id} initialNotes={notes} editable={permissions.canAddNote} />
        </Card>
      )}
      {tab === "activity" && <ActivityTab donor={donor} instrumentIds={instrumentIds} churchId={churchId} scopedUserId={scopedUserId} />}
    </div>
  );
}

function Card({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

async function OverviewTab({
  churchId,
  donor,
  aggregates,
  instruments,
  notes,
  canAddNote,
  canMerge,
  canGenerateStatements,
  wholeOrganization,
  canSendStatements,
  canViewDonorAddress,
  canEditDonorAddress,
  canConfirmDonorAddress,
}: any) {
  const { pw } = await getPaymentWording();
  // The charts and statements cover all giving, so someone limited to their own records does not get them.
  const trend = wholeOrganization ? await loadDonationTrend(churchId, undefined, "monthly") : [];
  const primaryInstrument = instruments[0] ?? null;
  const instrumentIds = instruments.map((i: any) => i.finixPaymentInstrumentId);
  const [fundBreakdown, methodMix] = await Promise.all([
    wholeOrganization ? loadDonorFundBreakdown(donor.id, churchId) : [],
    wholeOrganization ? loadDonorPaymentMethodMix(instrumentIds, churchId) : [],
  ]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 space-y-6">
        <DuplicateDonorsCard donorId={donor.id} canMerge={canMerge} />
        <Card title={pw("Giving Summary")}>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
            <Row label={pw("Total Donated")} value={formatCents(aggregates.totalDonatedCents)} />
            <Row label="WGC Processed" value={formatCents(aggregates.totalDonatedCents - aggregates.externalDonatedCents)} />
            <Row label={pw("External Donations")} value={formatCents(aggregates.externalDonatedCents)} />
            <Row label={pw("Net Donated")} value={formatCents(aggregates.netDonatedCents)} />
            <Row label={pw("Donation Count")} value={String(aggregates.donationCount)} />
            <Row label={pw("External Donation Count")} value={String(aggregates.externalDonationCount)} />
            <Row label={pw("Average Donation")} value={formatCents(aggregates.averageDonationCents)} />
            <Row label={pw("Largest Donation")} value={formatCents(aggregates.largestDonationCents)} />
            <Row label={pw("First Donation")} value={aggregates.firstDonationAt ? formatDateCDT(aggregates.firstDonationAt) : "—"} />
            <Row label={pw("Last Donation")} value={aggregates.lastDonationAt ? formatDateCDT(aggregates.lastDonationAt) : "—"} />
            <Row label="Refunded" value={formatCents(aggregates.refundedAmountCents)} />
            <Row label="Returned" value={formatCents(aggregates.returnedAmountCents)} />
            <Row label="Disputed Exposure" value={formatCents(aggregates.disputedAmountCents)} />
          </div>
        </Card>
        {wholeOrganization && (
          <Card title={pw("Donation Trend")}>
            <DonationTrendChart data={trend} />
          </Card>
        )}
        <StudentsSupportedCard donorId={donor.id} churchId={churchId} />
        {fundBreakdown.length > 0 && (
          <Card title="Fund/Campaign Breakdown">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
                    <th className="py-2 pr-4">Fund/Campaign</th>
                    <th className="py-2 pr-4 text-right">{pw("Donations")}</th>
                    <th className="py-2 pr-4 text-right">Gross</th>
                    <th className="py-2 pr-4 text-right">Refunded</th>
                    <th className="py-2 pr-4 text-right">Returned</th>
                    <th className="py-2 text-right">Net</th>
                  </tr>
                </thead>
                <tbody>
                  {fundBreakdown.map((f: any) => (
                    <tr key={f.fundId} className="border-t border-slate-50">
                      <td className="py-2 pr-4 font-semibold text-slate-800">{f.fundName}</td>
                      <td className="py-2 pr-4 text-right text-slate-600">{f.donationCount}</td>
                      <td className="py-2 pr-4 text-right text-slate-900 font-semibold">{formatCents(f.grossCents)}</td>
                      <td className="py-2 pr-4 text-right text-slate-600">{formatCents(f.refundedCents)}</td>
                      <td className="py-2 pr-4 text-right text-slate-600">{formatCents(f.returnedCents)}</td>
                      <td className="py-2 text-right font-semibold text-slate-900">{formatCents(f.netCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
        {methodMix.length > 0 && (
          <Card title="Payment Method Breakdown">
            <div className="space-y-2">
              {methodMix.map((m: any) => (
                <div key={m.method} className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">{titleCase(m.method)}</span>
                  <span className="font-semibold text-slate-900">
                    {formatCents(m.amountCents)} <span className="text-slate-400 font-normal">· {m.count}</span>
                  </span>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
      <div className="space-y-6">
        <Card title="Contact Information">
          <Row label="Email" value={donor.email || "—"} />
          <Row label="Phone" value={donor.phone || "—"} />
          {donor.companyName && <Row label="Organization" value={donor.companyName} />}
          <Row label={pw("Donor Since")} value={formatDateCDT(donor.createdAt)} />
        </Card>
        {canViewDonorAddress && (
          <Card title="Mailing Address">
            <DonorAddressCard
              donor={{
                id: donor.id,
                addressLine1: donor.addressLine1,
                addressLine2: donor.addressLine2,
                city: donor.city,
                state: donor.state,
                postalCode: donor.postalCode,
                country: donor.country,
                addressSource: donor.addressSource,
                addressVerified: donor.addressVerified,
                lastAddressConfirmedAt: donor.lastAddressConfirmedAt ? donor.lastAddressConfirmedAt.toISOString() : null,
                addressUpdatedAt: donor.addressUpdatedAt ? donor.addressUpdatedAt.toISOString() : null,
              }}
              canEdit={canEditDonorAddress}
              canConfirm={canConfirmDonorAddress}
              canViewSource={canViewDonorAddress}
            />
          </Card>
        )}
        {primaryInstrument && (
          <Card title="Primary Payment Method">
            <Row
              label={primaryInstrument.cardBrand || (primaryInstrument.bankLast4 ? "Bank Account" : "Unknown")}
              value={`•••• ${primaryInstrument.cardLast4 || primaryInstrument.bankLast4 || "—"}`}
            />
          </Card>
        )}
        <Card title="Internal Notes">
          <DonorNotesList donorId={donor.id} initialNotes={notes} editable={canAddNote} limit={3} />
        </Card>
        {wholeOrganization && (
          <Card title={pw("Year-End Donation Statements")}>
            <DonorStatementsPanel
              donorId={donor.id}
              donorName={donor.anonymousPreference ? pw("Anonymous Donor") : formatPersonName(donor.name)}
              donorEmail={donor.email}
              canGenerate={canGenerateStatements}
              canSend={canSendStatements}
            />
          </Card>
        )}
      </div>
    </div>
  );
}

async function DonationsTab({ instrumentIds, churchId, page, scopedUserId }: { instrumentIds: string[]; churchId: string; page: number; scopedUserId?: string }) {
  const { pw } = await getPaymentWording();
  const { rows, totalCount } = await loadDonorDonationsTab(instrumentIds, churchId, {}, page, DONATIONS_PAGE_SIZE, scopedUserId);
  const pageCount = Math.max(1, Math.ceil(totalCount / DONATIONS_PAGE_SIZE));

  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-x-auto">
      {rows.length === 0 ? (
        <div className="px-6 py-16 text-center">
          <h3 className="text-sm font-bold text-slate-900 mb-1">{pw("No donations")}</h3>
          <p className="text-sm text-slate-500">{pw("This donor's donation history will appear here.")}</p>
        </div>
      ) : (
        <table className="w-full text-sm min-w-[1100px]">
          <thead>
            <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50">
              <th className="px-6 py-3">Payment ID</th>
              <th className="px-6 py-3">Created</th>
              <th className="px-6 py-3 text-right">Amount</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3 text-right">Net Amount</th>
              <th className="px-6 py-3">Payment Method</th>
              <th className="px-6 py-3">Last Four</th>
              <th className="px-6 py-3">Settlement</th>
              <th className="px-6 py-3">Fund</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ transfer, refunds, payment }) => {
              const refund = computeRefundStatus(transfer, refunds);
              return (
                <tr key={transfer.id} className="border-t border-slate-50 hover:bg-slate-50">
                  <td className="px-6 py-3">
                    <Link href={`/merchant/transactions/payments?id=${transfer.finixTransferId}`} className="text-blue-600 hover:underline text-xs font-semibold">
                      {transfer.finixTransferId}
                    </Link>
                  </td>
                  <td className="px-6 py-3 text-slate-600 whitespace-nowrap">{formatDateTime(transfer.createdAtFinix)}</td>
                  <td className="px-6 py-3 text-right font-semibold text-slate-900">{formatCents(transfer.amountCents ?? 0)}</td>
                  <td className="px-6 py-3"><StateBadge state={resolveDisplayStatus(transfer.state, refund)} /></td>
                  <td className="px-6 py-3 text-right text-slate-600">{formatCents(refund.netAmountCents)}</td>
                  <td className="px-6 py-3 text-slate-600">{titleCase(transfer.type)}</td>
                  <td className="px-6 py-3 text-slate-600">—</td>
                  <td className="px-6 py-3">
                    {transfer.finixSettlementId ? (
                      <Link href={`/merchant/settlements?id=${transfer.finixSettlementId}`} className="text-blue-600 hover:underline text-xs">
                        {transfer.finixSettlementId}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-6 py-3 text-slate-600">{payment?.fundName || "Unspecified"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {rows.length > 0 && <Pagination page={page} pageCount={pageCount} total={totalCount} pageSize={DONATIONS_PAGE_SIZE} />}
    </div>
  );
}

async function ExternalDonationsTab({ donorId, churchId, scopedUserId }: { donorId: string; churchId: string; scopedUserId?: string }) {
  const { pw } = await getPaymentWording();
  const rows = await loadDonorExternalDonationsTab(donorId, churchId, scopedUserId);
  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
      <div className="px-6 py-3 border-b border-slate-100 bg-amber-50/50">
        <p className="text-xs text-amber-800">
          {pw("Cash, check, and other donations recorded by the organization outside WGC Payments — never processed by Finix, not included in WGC settlement/deposit/fee totals, but counted toward this donor's lifetime giving and annual statement.")}
        </p>
      </div>
      {rows.length === 0 ? (
        <div className="px-6 py-16 text-center">
          <h3 className="text-sm font-bold text-slate-900 mb-1">{pw("No external donations")}</h3>
          <p className="text-sm text-slate-500">{pw("Cash, check, and other offline gifts recorded for this donor will appear here.")}</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[900px]">
            <thead>
              <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide bg-slate-50">
                <th className="px-6 py-3">Date</th>
                <th className="px-6 py-3 text-right">Amount</th>
                <th className="px-6 py-3">Method</th>
                <th className="px-6 py-3">Fund</th>
                <th className="px-6 py-3">Reference</th>
                <th className="px-6 py-3">Receipt</th>
                <th className="px-6 py-3">Deductible</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id} className="border-t border-slate-50 hover:bg-slate-50">
                  <td className="px-6 py-3 whitespace-nowrap">
                    <Link href={`/merchant/donations/external/${d.id}`} className="text-blue-600 hover:underline">
                      {formatDateCDT(d.donationDate)}
                    </Link>
                  </td>
                  <td className="px-6 py-3 text-right font-semibold text-slate-900">{formatCents(d.donationAmountCents)}</td>
                  <td className="px-6 py-3 text-slate-600">
                    {d.paymentMethod === "OTHER" ? d.otherPaymentMethodName : EXTERNAL_PAYMENT_METHOD_LABELS[d.paymentMethod as ExternalPaymentMethod]}
                  </td>
                  <td className="px-6 py-3 text-slate-600">{d.fundName || "—"}</td>
                  <td className="px-6 py-3 text-slate-600">{d.externalTransactionId || d.checkNumber || d.confirmationNumber || "—"}</td>
                  <td className="px-6 py-3">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{receiptStatusLabel(d.receiptStatus)}</span>
                  </td>
                  <td className="px-6 py-3 text-slate-600">{d.isTaxDeductible ? "Yes" : "No"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

async function RecurringTab({ donorId, churchId, scopedUserId }: { donorId: string; churchId: string; scopedUserId?: string }) {
  const { pw } = await getPaymentWording();
  const subs = await loadDonorRecurringTab(donorId, churchId, scopedUserId);
  return (
    <Card title={pw("Recurring Donations")}>
      {subs.length === 0 ? (
        <p className="text-sm text-slate-500">{pw("Recurring donation schedules associated with this donor will appear here.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[900px]">
            <thead>
              <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
                <th className="py-2 pr-4">Subscription ID</th>
                <th className="py-2 pr-4">Created</th>
                <th className="py-2 pr-4 text-right">Amount</th>
                <th className="py-2 pr-4">Frequency</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Next Billing</th>
                <th className="py-2">Updated</th>
              </tr>
            </thead>
            <tbody>
              {subs.map((s) => (
                <tr key={s.id} className="border-t border-slate-50">
                  <td className="py-2 pr-4"><CopyableIdBadge id={s.finixSubscriptionId} /></td>
                  <td className="py-2 pr-4 text-slate-600 whitespace-nowrap">{formatDateTime(s.createdAtFinix)}</td>
                  <td className="py-2 pr-4 text-right font-semibold text-slate-900">{formatCents(s.amountCents ?? 0)}</td>
                  <td className="py-2 pr-4 text-slate-600">{titleCase(s.billingInterval)}</td>
                  <td className="py-2 pr-4"><StateBadge state={s.state} /></td>
                  <td className="py-2 pr-4 text-slate-600 whitespace-nowrap">{formatCalendarDateUTC(s.nextBillingDate)}</td>
                  <td className="py-2 text-slate-600 whitespace-nowrap">{formatDateTime(s.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

async function PaymentMethodsTab({ instruments }: { instruments: any[]; instrumentIds: string[]; churchId: string }) {
  const { pw } = await getPaymentWording();
  return (
    <Card title="Payment Methods">
      {instruments.length === 0 ? (
        <p className="text-sm text-slate-500">{pw("Payment methods associated with this donor will appear here after a secure donation is completed.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[900px]">
            <thead>
              <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
                <th className="py-2 pr-4">Type</th>
                <th className="py-2 pr-4">Brand</th>
                <th className="py-2 pr-4">Masked Number</th>
                <th className="py-2 pr-4">Account/Cardholder Name</th>
                <th className="py-2 pr-4">Expiration</th>
                <th className="py-2 pr-4">State</th>
                <th className="py-2">Created</th>
              </tr>
            </thead>
            <tbody>
              {instruments.map((i) => (
                <tr key={i.id} className="border-t border-slate-50">
                  <td className="py-2 pr-4 text-slate-600">{i.cardLast4 ? "Card" : i.bankLast4 ? "Bank Account" : titleCase(i.instrumentType)}</td>
                  <td className="py-2 pr-4 text-slate-600">{i.cardBrand || "—"}</td>
                  <td className="py-2 pr-4 text-slate-600">•••• {i.cardLast4 || i.bankLast4 || "—"}</td>
                  <td className="py-2 pr-4 text-slate-600">{i.accountHolderName || "—"}</td>
                  <td className="py-2 pr-4 text-slate-600">{i.cardExpirationMonth ? `${i.cardExpirationMonth}/${i.cardExpirationYear}` : "—"}</td>
                  <td className="py-2 pr-4"><StateBadge state={i.enabled === false ? "DISABLED" : i.state} /></td>
                  <td className="py-2 text-slate-600 whitespace-nowrap">{formatDateTime(i.createdAtFinix)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

async function GivingLinksTab({ instrumentIds, churchId, scopedUserId }: { instrumentIds: string[]; churchId: string; scopedUserId?: string }) {
  const { pw } = await getPaymentWording();
  const rows = await loadDonorGivingLinksTab(instrumentIds, churchId, scopedUserId);
  return (
    <Card title={pw("Giving Links")}>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">{pw("Giving Links this donor used will appear here.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[900px]">
            <thead>
              <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
                <th className="py-2 pr-4">{pw("Giving Link")}</th>
                <th className="py-2 pr-4">First Used</th>
                <th className="py-2 pr-4">Last Used</th>
                <th className="py-2 pr-4 text-right">Attempts</th>
                <th className="py-2 pr-4 text-right">{pw("Successful Donations")}</th>
                <th className="py-2 pr-4 text-right">{pw("Total Donated")}</th>
                <th className="py-2 text-right">Recurring Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ link, attempts, successful, totalCents, firstUsed, lastUsed, recurringCreated }) => (
                <tr key={link.id} className="border-t border-slate-50">
                  <td className="py-2 pr-4">
                    <Link href={`/merchant/giving-links/${link.id}`} className="text-blue-600 hover:underline font-semibold flex items-center gap-1">
                      {link.publicTitle} <ArrowUpRight className="w-3 h-3" />
                    </Link>
                  </td>
                  <td className="py-2 pr-4 text-slate-600 whitespace-nowrap">{firstUsed ? formatDateCDT(firstUsed) : "—"}</td>
                  <td className="py-2 pr-4 text-slate-600 whitespace-nowrap">{lastUsed ? formatDateCDT(lastUsed) : "—"}</td>
                  <td className="py-2 pr-4 text-right text-slate-600">{attempts}</td>
                  <td className="py-2 pr-4 text-right text-slate-600">{successful}</td>
                  <td className="py-2 pr-4 text-right font-semibold text-slate-900">{formatCents(totalCents)}</td>
                  <td className="py-2 text-right text-slate-600">{recurringCreated}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Students this donor has supported (Student Giving). Renders nothing when
 * the organization hasn't turned the feature on or the donor has no tagged gifts. */
async function StudentsSupportedCard({ donorId, churchId }: { donorId: string; churchId: string }) {
  const { pw } = await getPaymentWording();
  const church = await prisma.church.findUnique({ where: { id: churchId }, select: { studentGivingEnabled: true } });
  if (!church?.studentGivingEnabled) return null;
  const supported = await loadStudentsSupportedByDonor({ churchId, donorId });
  if (supported.length === 0) return null;
  return (
    <Card title="Students Supported">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500">
            <th className="py-2 pr-4">Student</th>
            <th className="py-2 pr-4">Term</th>
            <th className="py-2 pr-4 text-right">{pw("Gifts")}</th>
            <th className="py-2 text-right">Credited</th>
          </tr>
        </thead>
        <tbody>
          {supported.map((s) => (
            <tr key={`${s.studentId}|${s.termLabel}`} className="border-t border-slate-50">
              <td className="py-2 pr-4 font-semibold text-slate-800">
                <Link href={`/merchant/students/${s.studentId}?term=${encodeURIComponent(s.termLabel)}`} className="hover:text-indigo-600">{s.studentName}</Link>
              </td>
              <td className="py-2 pr-4 text-slate-600">{s.termLabel || "—"}</td>
              <td className="py-2 pr-4 text-right text-slate-600">{s.giftCount}</td>
              <td className="py-2 text-right font-semibold text-slate-900">{formatCents(s.totalCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

async function RefundsTab({ instrumentIds, churchId, scopedUserId }: { instrumentIds: string[]; churchId: string; scopedUserId?: string }) {
  const { pw } = await getPaymentWording();
  const refunds = await loadDonorRefundsTab(instrumentIds, churchId, scopedUserId);
  return (
    <Card title="Refunds">
      {refunds.length === 0 ? (
        <p className="text-sm text-slate-500">{pw("Refunds associated with this donor will appear here.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[800px]">
            <thead>
              <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
                <th className="py-2 pr-4">Refund ID</th>
                <th className="py-2 pr-4">Created</th>
                <th className="py-2 pr-4">Original Payment</th>
                <th className="py-2 pr-4 text-right">Amount</th>
                <th className="py-2 pr-4">State</th>
                <th className="py-2">Updated</th>
              </tr>
            </thead>
            <tbody>
              {refunds.map((r) => (
                <tr key={r.id} className="border-t border-slate-50">
                  <td className="py-2 pr-4">
                    <Link href={`/merchant/transactions/refunds/${r.finixReversalId}`} className="text-blue-600 hover:underline text-xs font-semibold">
                      {r.finixReversalId}
                    </Link>
                  </td>
                  <td className="py-2 pr-4 text-slate-600 whitespace-nowrap">{formatDateTime(r.createdAtFinix)}</td>
                  <td className="py-2 pr-4">
                    {r.finixOriginalTransferId ? (
                      <Link href={`/merchant/transactions/payments?id=${r.finixOriginalTransferId}`} className="text-blue-600 hover:underline text-xs">
                        {r.finixOriginalTransferId}
                      </Link>
                    ) : "—"}
                  </td>
                  <td className="py-2 pr-4 text-right font-semibold text-slate-900">{formatCents(r.amountCents ?? 0)}</td>
                  <td className="py-2 pr-4"><StateBadge state={r.state} /></td>
                  <td className="py-2 text-slate-600 whitespace-nowrap">{formatDateTime(r.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

async function BankReturnsTab({ instrumentIds, churchId, scopedUserId }: { instrumentIds: string[]; churchId: string; scopedUserId?: string }) {
  const { pw } = await getPaymentWording();
  const returns = await loadDonorBankReturnsTab(instrumentIds, churchId, scopedUserId);
  return (
    <Card title="Bank Returns">
      {returns.length === 0 ? (
        <p className="text-sm text-slate-500">{pw("ACH return activity associated with this donor will appear here.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[800px]">
            <thead>
              <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
                <th className="py-2 pr-4">Return ID</th>
                <th className="py-2 pr-4">Created</th>
                <th className="py-2 pr-4">Original ACH Payment</th>
                <th className="py-2 pr-4 text-right">Amount</th>
                <th className="py-2 pr-4">Reason</th>
                <th className="py-2">Updated</th>
              </tr>
            </thead>
            <tbody>
              {returns.map((r) => (
                <tr key={r.id} className="border-t border-slate-50">
                  <td className="py-2 pr-4">
                    <Link href={`/merchant/transactions/bank-returns/${r.bankReturnId}`} className="text-blue-600 hover:underline text-xs font-semibold">
                      {r.bankReturnId}
                    </Link>
                  </td>
                  <td className="py-2 pr-4 text-slate-600 whitespace-nowrap">{formatDateTime(r.createdAtFinix)}</td>
                  <td className="py-2 pr-4">
                    {r.originalTransferId ? (
                      <Link href={`/merchant/transactions/payments?id=${r.originalTransferId}`} className="text-blue-600 hover:underline text-xs">
                        {r.originalTransferId}
                      </Link>
                    ) : "—"}
                  </td>
                  <td className="py-2 pr-4 text-right font-semibold text-slate-900">{formatCents(r.amountCents ?? 0)}</td>
                  <td className="py-2 pr-4 text-slate-600">{r.reasonDescription || r.reasonCode || "—"}</td>
                  <td className="py-2 text-slate-600 whitespace-nowrap">{formatDateTime(r.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

async function DisputesTab({ instrumentIds, churchId, scopedUserId }: { instrumentIds: string[]; churchId: string; scopedUserId?: string }) {
  const { pw } = await getPaymentWording();
  const disputes = await loadDonorDisputesTab(instrumentIds, churchId, scopedUserId);
  return (
    <Card title="Disputes">
      {disputes.length === 0 ? (
        <p className="text-sm text-slate-500">{pw("Disputes related to this donor's payments will appear here.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[900px]">
            <thead>
              <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
                <th className="py-2 pr-4">Dispute ID</th>
                <th className="py-2 pr-4">Created</th>
                <th className="py-2 pr-4">Original Payment</th>
                <th className="py-2 pr-4 text-right">Amount</th>
                <th className="py-2 pr-4">Reason</th>
                <th className="py-2 pr-4">State</th>
                <th className="py-2">Updated</th>
              </tr>
            </thead>
            <tbody>
              {disputes.map((d) => (
                <tr key={d.id} className="border-t border-slate-50">
                  <td className="py-2 pr-4">
                    <Link href={`/merchant/disputes/${d.finixDisputeId}`} className="text-blue-600 hover:underline text-xs font-semibold">
                      {d.finixDisputeId}
                    </Link>
                  </td>
                  <td className="py-2 pr-4 text-slate-600 whitespace-nowrap">{formatDateTime(d.createdAtFinix)}</td>
                  <td className="py-2 pr-4">
                    {d.finixTransferId ? (
                      <Link href={`/merchant/transactions/payments?id=${d.finixTransferId}`} className="text-blue-600 hover:underline text-xs">
                        {d.finixTransferId}
                      </Link>
                    ) : "—"}
                  </td>
                  <td className="py-2 pr-4 text-right font-semibold text-slate-900">{formatCents(d.amountCents ?? 0)}</td>
                  <td className="py-2 pr-4 text-slate-600">{titleCase(d.reason)}</td>
                  <td className="py-2 pr-4"><StateBadge state={d.state} /></td>
                  <td className="py-2 text-slate-600 whitespace-nowrap">{formatDateTime(d.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

async function ActivityTab({ donor, instrumentIds, churchId, scopedUserId }: { donor: any; instrumentIds: string[]; churchId: string; scopedUserId?: string }) {
  const { pw } = await getPaymentWording();
  const events = await loadDonorActivityTab(donor, instrumentIds, churchId, scopedUserId);
  return (
    <Card title="Activity">
      {events.length === 0 ? (
        <p className="text-sm text-slate-500">{pw("Donor activity will appear here as donations and account events occur.")}</p>
      ) : (
        <div className="space-y-4">
          {events.map((e, i) => (
            <div key={i} className="flex gap-3">
              <div className="flex flex-col items-center pt-1">
                <span className="w-2 h-2 rounded-full bg-slate-400" />
                {i < events.length - 1 && <span className="w-px flex-1 bg-slate-200 mt-1" />}
              </div>
              <div className="pb-1">
                {e.href ? (
                  <Link href={e.href} className="text-sm font-semibold text-blue-600 hover:underline">
                    {e.label}
                  </Link>
                ) : (
                  <p className="text-sm font-semibold text-slate-800">{e.label}</p>
                )}
                {e.sublabel && <p className="text-xs text-slate-500">{e.sublabel}</p>}
                <p className="text-xs text-slate-400">
                  {formatDateTime(e.date)}
                  {e.amountCents != null && ` · ${formatCents(e.amountCents)}`}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
