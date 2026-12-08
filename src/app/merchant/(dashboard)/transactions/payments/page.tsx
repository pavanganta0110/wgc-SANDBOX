import ScopedHistoryNotice from "@/components/merchant/ScopedHistoryNotice";
import { newestTransfersByIds } from "@/lib/payments/newestTransfersByIds";
import { allowedFundIdsFor } from "@/lib/giving/fundPermissions";
import GroupLabel from "@/components/merchant/reporting/ui/GroupLabel";
import KpiTile from "@/components/merchant/reporting/overview/KpiTile";
import Avatar from "@/components/merchant/reporting/ui/Avatar";
import EmptyState from "@/components/merchant/reporting/ui/EmptyState";
import PageHeader from "@/components/merchant/reporting/ui/PageHeader";
import { prisma } from "@/lib/prisma";
import { formatCents } from "@/lib/format";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { buildFinixTransferScope, buildPaymentScope, buildTransferRecordScope, resolveScopedUserId } from "@/lib/auth/scopes";
import PaymentsFilterBar from "@/components/merchant/PaymentsFilterBar";
import PaymentsHeaderActions from "@/components/merchant/PaymentsHeaderActions";
import CopyableIdBadge from "@/components/merchant/CopyableIdBadge";
import ClickableTableRow from "@/components/merchant/ClickableTableRow";
import { Printer, CreditCard, DollarSign, Wallet } from "lucide-react";
import PaymentDetailPanel from "@/components/merchant/PaymentDetailPanel";
import StateBadge from "@/components/merchant/StateBadge";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { resolveDateRange } from "@/lib/dateRangePresets";
import { computeRefundStatus, resolveDisplayStatus } from "@/lib/finix/refundStatus";
import { formatPersonName } from "@/lib/formatPersonName";
import { formatDateTimeCDT } from "@/lib/formatDateTimeCDT";
import { reconcilePendingPayments } from "@/lib/finix/sync/paymentReconciliation";
import { resolveFundFilteredTransferIds } from "@/lib/giving/fundAssignment";
import { getRevenueBySource, buildSourceClassifier, SOURCE_KEYS, SOURCE_LABELS, type RevenueSourceKey } from "@/lib/reporting/revenueBySource";
import { PaymentInstrumentCell, InstrumentTypeCell } from "@/components/merchant/PaymentInstrumentDisplay";
import { intersectIdSets, normalizeSearchQuery, resolveSearchMatchedTransferIds } from "@/lib/payments/search";
import { modeLabel } from "@/lib/settings/paymentMode";
import { getPaymentWording } from "@/lib/settings/paymentWording";
import { getFeeRates } from "@/lib/giving/merchantRates";

const REFUND_DERIVED_STATES = new Set(["REFUNDED", "PARTIALLY_REFUNDED", "REFUND_PENDING"]);

export default async function PaymentsListPage({
  searchParams,
}: {
  searchParams: Promise<{
    state?: string;
    last4?: string;
    buyer?: string;
    q?: string;
    range?: string;
    from?: string;
    to?: string;
    id?: string;
    fund?: string;
    source?: string;
    takePayment?: string;
  }>;
}) {
  const { pw } = await getPaymentWording();
  const auth = await requireMerchantSession();
  const churchId = auth.churchId;
  const viewScope = await resolveViewScope(auth);
  // Team-access Checkpoint 4A: FinixTransfer has no attribution column of
  // its own — buildFinixTransferScope bridges through Payment.attributedUserId
  // (see that helper's comment). Organization scope still includes
  // unattributed transfers, matching the approved payment-scope policy.
  const transferScope = await buildFinixTransferScope(auth, viewScope);
  const { state, last4, buyer, q, range, from, to, id, fund, source, takePayment } = await searchParams;
  const { from: startDate, to: endDate } = resolveDateRange(range, from, to, await getOrgTimeZone(auth.churchId));
  const dateFilter = startDate ? { gte: startDate, ...(endDate ? { lte: endDate } : {}) } : undefined;

  const church = await prisma.church.findUnique({ where: { id: churchId } });
  const pricing = await prisma.churchPricing.findUnique({ where: { churchId } });

  // Typeahead suggestions only — current catalog names plus any distinct
  // historical Payment.fundName snapshots (covers renamed/archived funds
  // whose old name no longer appears in the live Fund catalog). Scoped to
  // the church only; the actual filter below is what enforces view scope.
  // A fundraiser only gets fund names from their own giving links and their own payments.
  const allowedFunds = await allowedFundIdsFor(auth);
  const [catalogFunds, historicalFundNames] = await Promise.all([
    prisma.fund.findMany({ where: { churchId, ...(allowedFunds ? { id: { in: [...allowedFunds] } } : {}) }, orderBy: { displayOrder: "asc" }, select: { name: true } }),
    // Grouped in the database: `distinct` would read every payment into the server first.
    prisma.payment.groupBy({ by: ["fundName"], where: { churchId, fundName: { not: null }, ...(allowedFunds ? { attributedUserId: auth.userId } : {}) }, orderBy: { fundName: "asc" }, take: 200 }),
  ]);
  const fundSuggestions = [...new Set([...catalogFunds.map((f) => f.name), ...historicalFundNames.map((p) => p.fundName as string)])].sort();

  // Refund-derived states (REFUNDED, etc.) aren't a real value of the
  // transfer's own `state` column — the underlying charge state stays
  // SUCCEEDED even after a full refund. Those get filtered in-memory below
  // instead of at the DB level.
  const isRefundDerivedFilter = state ? REFUND_DERIVED_STATES.has(state) : false;

  // Self-healing fallback for missed/delayed transfer.updated webhooks —
  // bounded and throttled (see paymentReconciliation.ts), so a payment
  // stuck showing PENDING is corrected on the next page view instead of
  // needing a redeploy or manual intervention.
  const { after } = require("next/server");
  after(async () => {
    try {
      await reconcilePendingPayments(churchId);
    } catch (err) {
      console.error("Pending-payment reconciliation pass failed:", err);
    }
  });

  // Fund / Designation filter is resolved server-side against the
  // Payment.fundName snapshot (never the live Fund catalog, so a renamed
  // or archived fund still matches its historical transactions) and scoped
  // through buildPaymentScope — the same organization/team-member/
  // fundraiser attribution rules as every other view here, derived only
  // from the authenticated session, never a client-supplied value.
  const fundMatchedTransferIds = fund
    ? await resolveFundFilteredTransferIds(buildPaymentScope(auth, viewScope), fund)
    : null;

  const paymentScope = buildPaymentScope(auth, viewScope);
  const [revenueBySource, classifySource] = await Promise.all([
    getRevenueBySource(paymentScope, churchId, dateFilter),
    buildSourceClassifier(churchId),
  ]);

  // Source filter: resolve the matching transfer ids server-side (same
  // scope as the table) and intersect with the fund filter if both are set.
  const sourceFilter = SOURCE_KEYS.includes(source as RevenueSourceKey) ? (source as RevenueSourceKey) : null;
  let sourceMatchedTransferIds: string[] | null = null;
  if (sourceFilter) {
    const scoped = await prisma.payment.findMany({
      where: { ...paymentScope, finixTransferId: { not: null } },
      select: { id: true, givingLinkId: true, finixTransferId: true },
    });
    sourceMatchedTransferIds = scoped
      .filter((p) => classifySource(p) === sourceFilter)
      .map((p) => p.finixTransferId as string);
  }

  // Free-text search (payer, student ID/name, amount, note, term, transaction id), resolved server-side against the
  // same scopes as the table and intersected with the other id-based filters below.
  const searchQuery = normalizeSearchQuery(q);
  const searchMatchedTransferIds = searchQuery
    ? await resolveSearchMatchedTransferIds({ churchId, paymentScope, transferScope, query: searchQuery })
    : null;
  const idFilter = intersectIdSets([fundMatchedTransferIds, sourceMatchedTransferIds, searchMatchedTransferIds]);

  // A source, fund or search filter can match more ids than one query accepts.
  const transfers = await newestTransfersByIds(idFilter, 100, (ids) =>
    prisma.finixTransfer.findMany({
      where: {
        ...transferScope,
        AND: [
          { OR: [{ subtype: null }, { NOT: { subtype: { contains: "RETURN" } } }] },
        ],
        ...(state && !isRefundDerivedFilter ? { state } : {}),
        ...(dateFilter ? { createdAtFinix: dateFilter } : {}),
        ...(ids ? { finixTransferId: { in: ids } } : {}),
      },
      orderBy: { createdAtFinix: "desc" },
      take: 100,
    }),
  );

  const instrumentIds = transfers
    .map((t) => t.finixPaymentInstrumentId)
    .filter((id): id is string => Boolean(id));
  const instruments = instrumentIds.length
    ? await prisma.finixPaymentInstrumentSnapshot.findMany({
        where: { finixPaymentInstrumentId: { in: instrumentIds } },
      })
    : [];
  const instrumentMap = new Map(instruments.map((i) => [i.finixPaymentInstrumentId, i]));

  const donorIds = instruments.map((i) => i.donorId).filter((did): did is string => Boolean(did));
  const donors = donorIds.length
    ? await prisma.donor.findMany({ where: { id: { in: donorIds } } })
    : [];
  const donorMap = new Map(donors.map((d) => [d.id, d]));

  const transferIds = transfers.map((t) => t.finixTransferId);
  const refunds = transferIds.length
    ? await prisma.finixRefundOrReversal.findMany({
        where: { finixOriginalTransferId: { in: transferIds } },
      })
    : [];
  const refundsByTransfer = new Map<string, typeof refunds>();
  for (const r of refunds) {
    if (!r.finixOriginalTransferId) continue;
    const list = refundsByTransfer.get(r.finixOriginalTransferId) ?? [];
    list.push(r);
    refundsByTransfer.set(r.finixOriginalTransferId, list);
  }

  const payments = transferIds.length
    ? await prisma.payment.findMany({
        where: { churchId, finixTransferId: { in: transferIds } },
        select: { id: true, givingLinkId: true, finixTransferId: true, fundName: true, note: true, customQuestion: true, customAnswer: true, studentId: true, studentTermLabel: true },
      })
    : [];
  const studentIds = [...new Set(payments.map((p) => p.studentId).filter((sid): sid is string => Boolean(sid)))];
  const students = studentIds.length
    ? await prisma.student.findMany({ where: { churchId, id: { in: studentIds } }, select: { id: true, studentNumber: true, firstName: true, lastName: true } })
    : [];
  const studentById = new Map(students.map((st) => [st.id, st]));
  const paymentByTransfer = new Map(payments.filter((p) => p.finixTransferId).map((p) => [p.finixTransferId as string, p]));

  const rows = transfers
    .map((t) => {
      const instrument = instrumentMap.get(t.finixPaymentInstrumentId ?? "");
      const donor = instrument?.donorId ? donorMap.get(instrument.donorId) : undefined;
      const refund = computeRefundStatus(t, refundsByTransfer.get(t.finixTransferId) ?? []);
      const displayStatus = resolveDisplayStatus(t.state, refund);
      const payment = paymentByTransfer.get(t.finixTransferId);
      return { transfer: t, instrument, donor, refund, displayStatus, payment };
    })
    .filter(({ instrument, donor, displayStatus }) => {
      if (last4) {
        const l4 = instrument?.cardLast4 || instrument?.bankLast4;
        if (l4 !== last4) return false;
      }
      if (buyer) {
        const name = donor?.name || instrument?.accountHolderName || "";
        if (!name.toLowerCase().includes(buyer.toLowerCase())) return false;
      }
      if (isRefundDerivedFilter && displayStatus !== state) return false;
      // Fund filtering already happened server-side above (fundMatchedTransferIds).
      return true;
    });

  // Columns that only matter to orgs using them: student ID/name (Student Giving), the term field, and the payment
  // note (payment mode, where staff identify payments by note). Everyone else sees the table exactly as before.
  const showStudentCols = Boolean(church?.studentGivingEnabled);
  const showTermCol = Boolean(church?.studentGivingEnabled || church?.termFieldEnabled);
  const showNoteCol = Boolean(church?.paymentMode);
  // The answer to an org's own giving-page question ("How did you hear about us?"); only shown once someone has answered.
  const showAnswerCol = payments.some((p) => Boolean(p.customAnswer));

  const sourceRows = revenueBySource.rows.filter((r) => r.key !== "OTHER" || r.count > 0);

  return (
    <div>
      <ScopedHistoryNotice auth={auth} viewScope={viewScope} />
      <div className="mb-6">
        <PageHeader
          parent={{ label: "Transactions", href: "/merchant/transactions/payments" }}
          current="Payments"
          title="Payments"
          subtitle={pw("Every card and bank payment, with its status, fund and receipt.")}
          actions={
            <>
        <PaymentsHeaderActions
          key={takePayment ?? "closed"}
          openOnLoad={takePayment === "1" && auth.role !== "viewer"}
          finixMerchantId={church?.finixMerchantId || ""}
          churchName={church?.name || ""}
          pricing={{
            cardPercentageFee: pricing?.cardPercentageFee ?? null,
            cardFixedFeeCents: pricing?.cardFixedFeeCents ?? null,
            achFixedFeeCents: pricing?.achFixedFeeCents ?? null, rates: await getFeeRates(churchId),
          }}
        />
            </>
          }
        />
      </div>

      <section aria-label="Totals" className="@container mb-6">
        <GroupLabel hint="Selected range">Received</GroupLabel>
        {/* Columns follow the space the page has, which the menu and the assistant panel narrow. */}
        <div className={`grid grid-cols-2 gap-3 @2xl:grid-cols-4 ${sourceRows.length > 3 ? "@4xl:grid-cols-6" : "@4xl:grid-cols-5"}`}>
          <KpiTile
            size="lg"
            className="col-span-2"
            label="Total received"
            value={formatCents(revenueBySource.totalCents)}
            icon={<DollarSign className="h-5 w-5" />}
            hint={`${revenueBySource.totalCount} payment${revenueBySource.totalCount === 1 ? "" : "s"}`}
          />
          {sourceRows.map((r, i) => (
            <KpiTile
              key={r.key}
              // On phones (two columns) an odd last tile takes the whole row.
              className={i === sourceRows.length - 1 && sourceRows.length % 2 === 1 ? "col-span-2 @2xl:col-span-1" : ""}
              label={pw(r.label)}
              value={formatCents(r.grossCents)}
              icon={<Wallet className="h-4 w-4" />}
              hint={`${r.count} payment${r.count === 1 ? "" : "s"}`}
            />
          ))}
        </div>
      </section>

      <PaymentsFilterBar fundSuggestions={fundSuggestions} />

      <div className="flex items-start gap-6">
      <div className="flex-1 min-w-0 wgc-card overflow-x-auto">
        {rows.length === 0 ? (
            <EmptyState icon={<CreditCard className="h-5 w-5" />} title="No payments found" body="No payments match these filters." />
          ) : (
          <table className="wgc-table min-w-[960px]">
            <thead>
              <tr>
                <th>ID</th>
                <th>Created</th>
                <th>{modeLabel(church?.paymentMode, "donor")}</th>
                {showStudentCols && <th>Student ID</th>}
                {showStudentCols && <th>Student</th>}
                {showTermCol && <th>Term</th>}
                {showNoteCol && <th>Note</th>}
                {showAnswerCol && <th>Donor answer</th>}
                <th className="text-right">Amount</th>
                <th>State</th>
                <th>Payment Instrument</th>
                <th>Instrument Type</th>
                <th>Fund</th>
                <th>Source</th>
                <th>Receipt</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ transfer: t, instrument, donor, refund, displayStatus, payment }) => {
                const last4Value = instrument?.cardLast4 || instrument?.bankLast4;
                const isFailed = (t.state || "").toUpperCase() === "FAILED";

                return (
                  <ClickableTableRow
                    key={t.id}
                    id={t.finixTransferId}
                    className={id === t.finixTransferId ? "bg-indigo-50" : ""}
                  >
                    <td>
                      <CopyableIdBadge id={t.finixTransferId} />
                    </td>
                    <td className="text-slate-600 whitespace-nowrap">
                      {formatDateTimeCDT(t.createdAtFinix)}
                    </td>
                    <td>
                      <span className="inline-flex items-center gap-2.5 whitespace-nowrap font-semibold text-slate-900">
                        <Avatar name={formatPersonName(donor?.name, instrument?.accountHolderName)} size="sm" />
                        {formatPersonName(donor?.name, instrument?.accountHolderName)}
                      </span>
                    </td>
                    {showStudentCols && (
                      <td className="text-slate-600 whitespace-nowrap">
                        {payment?.studentId ? studentById.get(payment.studentId)?.studentNumber ?? "—" : "—"}
                      </td>
                    )}
                    {showStudentCols && (
                      <td className="text-slate-700">
                        {payment?.studentId && studentById.get(payment.studentId)
                          ? `${studentById.get(payment.studentId)!.firstName} ${studentById.get(payment.studentId)!.lastName}`
                          : "—"}
                      </td>
                    )}
                    {showTermCol && <td className="text-slate-600 whitespace-nowrap">{payment?.studentTermLabel || "—"}</td>}
                    {showNoteCol && <td className="text-slate-600 max-w-[220px] break-words">{payment?.note || "—"}</td>}
                    {showAnswerCol && (
                      <td className="text-slate-600 max-w-[240px] break-words">
                        {payment?.customAnswer ? (
                          <>
                            <span className="block text-xs text-slate-400">{payment.customQuestion}</span>
                            {payment.customAnswer}
                          </>
                        ) : "—"}
                      </td>
                    )}
                    <td className="text-right font-semibold text-slate-900">
                      {formatCents(t.amountCents ?? 0)}
                      {refund.refundStatus !== "NONE" && refund.refundStatus !== "PENDING" && (
                        <>
                          <p className="text-xs font-medium text-rose-600">
                            Refunded {formatCents(refund.refundedCents)}
                          </p>
                          <p className="text-xs font-normal text-slate-400">
                            Net {formatCents(refund.netAmountCents)}
                          </p>
                        </>
                      )}
                      {refund.refundStatus === "PENDING" && (
                        <p className="text-xs font-medium text-amber-600">Refund pending</p>
                      )}
                    </td>
                    <td>
                      <StateBadge state={displayStatus} />
                      {isFailed && t.failureCode && (
                        <p className="text-xs text-slate-400 mt-0.5">{t.failureCode}</p>
                      )}
                    </td>
                    <td>
                      <PaymentInstrumentCell
                        cardBrand={instrument?.cardBrand}
                        paymentMethodType={instrument?.paymentMethodType}
                        last4={last4Value}
                        holderName={instrument?.accountHolderName}
                      />
                    </td>
                    <td>
                      <InstrumentTypeCell paymentMethodType={instrument?.paymentMethodType} cardType={instrument?.cardType} />
                    </td>
                    <td className="text-slate-600">
                      {payment?.fundName ||
                        ((t.tagsJson as Record<string, string> | null)?.source === "wgc_invoice_payment"
                          ? `Invoice ${(t.tagsJson as Record<string, string>).invoiceNumber || ""}`
                          : "Unspecified")}
                    </td>
                    <td className="text-slate-600 whitespace-nowrap">
                      {payment
                        ? pw(SOURCE_LABELS[classifySource(payment)].replace(/ \(.*\)$/, ""))
                        : "—"}
                    </td>
                    <td>
                      {payment ? (
                        <a
                          href={`/api/merchant/transactions/payments/${t.finixTransferId}/receipt-view`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="View / print receipt"
                          aria-label="View or print receipt"
                          className="inline-flex text-slate-400 hover:text-indigo-600"
                        >
                          <Printer className="w-4 h-4" />
                        </a>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                  </ClickableTableRow>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {id && (
          <PaymentDetailPanel
            transferId={id}
            churchId={churchId}
            scope={await buildTransferRecordScope(churchId, resolveScopedUserId(auth, viewScope))}
          />
        )}
      </div>
    </div>
  );
}
