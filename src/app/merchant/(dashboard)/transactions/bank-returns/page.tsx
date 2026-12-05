import EmptyState from "@/components/merchant/reporting/ui/EmptyState";
import PageHeader from "@/components/merchant/reporting/ui/PageHeader";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { formatCents } from "@/lib/format";
import { getSettlementPermissions } from "@/lib/finix/settlementPermissions";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { resolveDateRange } from "@/lib/dateRangePresets";
import CopyableIdBadge from "@/components/merchant/CopyableIdBadge";
import ClickableTableRow from "@/components/merchant/ClickableTableRow";
import StateBadge from "@/components/merchant/StateBadge";
import { formatPersonName } from "@/lib/formatPersonName";
import { formatDateCDT, formatTimeCDT } from "@/lib/formatDateTimeCDT";
import { formatAchReturnReason } from "@/lib/finix/achReturnReasonCodes";
import BankReturnDetailPanel from "@/components/merchant/BankReturnDetailPanel";
import BankReturnFilterBar from "@/components/merchant/BankReturnFilterBar";
import BankReturnRowActions from "@/components/merchant/BankReturnRowActions";
import { parseVisibleBankReturnColumns } from "@/lib/bankReturnColumns";
import { PinButton } from "@/components/merchant/PaymentDetailActions";
import { Landmark } from "lucide-react";
import { redirectIfViewAsLacksSettlementAccess } from "@/lib/auth/viewAsAccess";

function StackedDateTime({ date }: { date: Date | null | undefined }) {
  if (!date) return <span className="text-slate-400">—</span>;
  return (
    <div className="whitespace-nowrap">
      <p className="text-slate-700">{formatDateCDT(date)}</p>
      <p className="text-xs text-slate-400">{formatTimeCDT(date)} CDT</p>
    </div>
  );
}

export default async function BankReturnsPage({
  searchParams,
}: {
  searchParams: Promise<{
    range?: string;
    from?: string;
    to?: string;
    last4?: string;
    amount?: string;
    buyer?: string;
    org?: string;
    cols?: string;
    id?: string;
  }>;
}) {
  const session = await getSession();
  // Team-access Checkpoint 4A: ACH returns are organization-level financial
  // data with no row-level attribution today. Per the approved fallback
  // ("if safe row-level scoping cannot be implemented immediately, deny
  // FUNDRAISER and VIEWER entirely"), gated the same as settlements/deposits
  // rather than left open to every authenticated org member as it was.
  if (!session?.churchId || !getSettlementPermissions(session.role).canView) {
    redirect("/merchant/dashboard");
  }
  await redirectIfViewAsLacksSettlementAccess();
  const churchId = session.churchId;
  const { range, from, to, last4, amount, buyer: buyerFilter, org, cols, id } = await searchParams;
  const { from: startDate, to: endDate } = resolveDateRange(range, from, to, await getOrgTimeZone(session.churchId));
  const dateFilter = startDate ? { gte: startDate, ...(endDate ? { lte: endDate } : {}) } : undefined;
  const visibleCols = parseVisibleBankReturnColumns(cols);

  const returns = await prisma.bankReturn.findMany({
    where: {
      churchId,
      ...(dateFilter ? { createdAtFinix: dateFilter } : {}),
    },
    orderBy: { createdAtFinix: "desc" },
    take: 200,
  });

  const church = await prisma.church.findUnique({ where: { id: churchId } });

  const instrumentIds = returns
    .map((r) => r.finixPaymentInstrumentId)
    .filter((iid): iid is string => Boolean(iid));
  const instruments = instrumentIds.length
    ? await prisma.finixPaymentInstrumentSnapshot.findMany({
        where: { finixPaymentInstrumentId: { in: instrumentIds } },
      })
    : [];
  const instrumentMap = new Map(instruments.map((i) => [i.finixPaymentInstrumentId, i]));

  const buyerIds = returns.map((r) => r.buyerId).filter((bid): bid is string => Boolean(bid));
  const donors = buyerIds.length
    ? await prisma.donor.findMany({ where: { id: { in: buyerIds } } })
    : [];
  const donorMap = new Map(donors.map((d) => [d.id, d]));

  const rows = returns.filter((r) => {
    const instrument = r.finixPaymentInstrumentId ? instrumentMap.get(r.finixPaymentInstrumentId) : null;
    const donor = r.buyerId ? donorMap.get(r.buyerId) : null;

    if (last4 && instrument?.bankLast4 !== last4) return false;
    if (amount) {
      const cents = Math.round(parseFloat(amount) * 100);
      if (!Number.isNaN(cents) && r.amountCents !== cents) return false;
    }
    if (buyerFilter) {
      const name = donor?.name || instrument?.accountHolderName || "";
      if (!name.toLowerCase().includes(buyerFilter.toLowerCase())) return false;
    }
    if (org) {
      const orgName = church?.name || "";
      if (!orgName.toLowerCase().includes(org.toLowerCase())) return false;
    }
    return true;
  });

  return (
    <div>
      <div className="mb-6">
        <PageHeader
          parent={{ label: "Transactions", href: "/merchant/transactions/payments" }}
          current="Bank Returns"
          title="Bank Returns"
          subtitle="ACH payments the bank sent back, with the reason code."
          actions={
            <>
        <PinButton />
            </>
          }
        />
      </div>

      <BankReturnFilterBar exportHref="/api/merchant/transactions/bank-returns/export" />

      <div className="flex items-start gap-6">
        <div className="flex-1 min-w-0 wgc-card overflow-x-auto">
          {rows.length === 0 ? (
            <EmptyState icon={<Landmark className="h-5 w-5" />} title="No bank returns found" body="No bank returns match these filters. ACH returns will show here automatically." />
          ) : (
            <table className="wgc-table min-w-[1100px]">
              <thead>
                <tr>
                  <th>ID</th>
                  {visibleCols.has("created") && <th>Created (CDT)</th>}
                  {visibleCols.has("organization") && <th>Organization</th>}
                  {visibleCols.has("buyer") && <th>Buyer</th>}
                  {visibleCols.has("amount") && <th className="text-right">Amount</th>}
                  {visibleCols.has("instrument") && <th>Payment Instrument</th>}
                  {visibleCols.has("reason") && <th>Reason Code</th>}
                  {visibleCols.has("updated") && <th>Updated (CDT)</th>}
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const instrument = r.finixPaymentInstrumentId ? instrumentMap.get(r.finixPaymentInstrumentId) : null;
                  const donor = r.buyerId ? donorMap.get(r.buyerId) : null;
                  const isSelected = id === r.bankReturnId;

                  return (
                    <ClickableTableRow
                      key={r.id}
                      id={r.bankReturnId}
                      className={isSelected ? "bg-indigo-50" : ""}
                    >
                      <td>
                        <CopyableIdBadge id={r.bankReturnId} />
                      </td>
                      {visibleCols.has("created") && (
                        <td>
                          <StackedDateTime date={r.createdAtFinix} />
                        </td>
                      )}
                      {visibleCols.has("organization") && (
                        <td className="text-slate-700">{church?.name || "—"}</td>
                      )}
                      {visibleCols.has("buyer") && (
                        <td>
                          <p className="text-slate-800 font-medium">
                            {formatPersonName(donor?.name, instrument?.accountHolderName)}
                          </p>
                          {donor?.email && <p className="text-xs text-slate-400">{donor.email}</p>}
                        </td>
                      )}
                      {visibleCols.has("amount") && (
                        <td className="text-right">
                          <span className="font-bold text-slate-900">{formatCents(r.amountCents ?? 0)}</span>{" "}
                          <span className="text-xs text-slate-400">{r.currency || "USD"}</span>
                        </td>
                      )}
                      {visibleCols.has("instrument") && (
                        <td>
                          <div className="flex items-center gap-2">
                            <Landmark className="w-4 h-4 text-slate-400 shrink-0" />
                            <div>
                              <p className="text-slate-700">••••{instrument?.bankLast4 || "----"}</p>
                              {instrument?.accountHolderName && (
                                <p className="text-xs text-slate-400">{instrument.accountHolderName}</p>
                              )}
                            </div>
                          </div>
                        </td>
                      )}
                      {visibleCols.has("reason") && (
                        <td className="text-slate-700">{formatAchReturnReason(r.reasonCode)}</td>
                      )}
                      {visibleCols.has("updated") && (
                        <td>
                          <StackedDateTime date={r.updatedAtFinix} />
                        </td>
                      )}
                      <td>
                        <BankReturnRowActions originalTransferId={r.originalTransferId} bankReturnId={r.bankReturnId} />
                      </td>
                    </ClickableTableRow>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {id && <BankReturnDetailPanel bankReturnId={id} churchId={churchId} />}
      </div>
    </div>
  );
}
