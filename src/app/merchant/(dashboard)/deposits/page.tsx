import EmptyState from "@/components/merchant/reporting/ui/EmptyState";
import PageHeader from "@/components/merchant/reporting/ui/PageHeader";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { redirectIfViewAsLacksSettlementAccess } from "@/lib/auth/viewAsAccess";
import { getSettlementPermissions } from "@/lib/finix/settlementPermissions";
import { prisma } from "@/lib/prisma";
import { formatCents } from "@/lib/format";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { resolveDateRange } from "@/lib/dateRangePresets";
import CopyableIdBadge from "@/components/merchant/CopyableIdBadge";
import ClickableTableRow from "@/components/merchant/ClickableTableRow";
import StateBadge from "@/components/merchant/StateBadge";
import { formatDateCDT, formatTimeCDT } from "@/lib/formatDateTimeCDT";
import DepositDetailPanel from "@/components/merchant/DepositDetailPanel";
import DepositFilterBar from "@/components/merchant/DepositFilterBar";
import DepositRowActions from "@/components/merchant/DepositRowActions";
import { parseVisibleDepositColumns, formatFundingSpeed } from "@/lib/depositColumns";
import { resolveActiveBankAccount } from "@/lib/organization/bankAccountResolver";
import { PinButton } from "@/components/merchant/PaymentDetailActions";
import { Landmark, PiggyBank } from "lucide-react";

function StackedDateTime({ date }: { date: Date | null | undefined }) {
  if (!date) return <span className="text-slate-400">—</span>;
  return (
    <div className="whitespace-nowrap">
      <p className="text-slate-700">{formatDateCDT(date)}</p>
      <p className="text-xs text-slate-400">{formatTimeCDT(date)} CDT</p>
    </div>
  );
}

export default async function DepositsPage({
  searchParams,
}: {
  searchParams: Promise<{
    state?: string;
    range?: string;
    from?: string;
    to?: string;
    amount?: string;
    org?: string;
    cols?: string;
    id?: string;
  }>;
}) {
  const session = await getSession();
  // Deposits are organization-level payout data (destination bank account,
  // net settled amounts) — same tier as Settlements, so gated by the same
  // permission. Previously this page had no role gate at all beyond the
  // coarse middleware session check, so any authenticated org member —
  // including FUNDRAISER/VIEWER — could load every deposit and the org's
  // bank destination details.
  if (!session?.churchId || !getSettlementPermissions(session.role).canView) {
    redirect("/merchant/dashboard");
  }
  await redirectIfViewAsLacksSettlementAccess();
  const churchId = session.churchId;
  const { state, range, from, to, amount, org, cols, id } = await searchParams;
  const { from: startDate, to: endDate } = resolveDateRange(range, from, to, await getOrgTimeZone(session.churchId));
  const dateFilter = startDate ? { gte: startDate, ...(endDate ? { lte: endDate } : {}) } : undefined;
  const visibleCols = parseVisibleDepositColumns(cols);

  const deposits = await prisma.finixFundingTransferAttempt.findMany({
    where: {
      churchId,
      ...(state ? { state } : {}),
      ...(dateFilter ? { createdAtFinix: dateFilter } : {}),
    },
    orderBy: { createdAtFinix: "desc" },
    take: 200,
  });

  const church = await prisma.church.findUnique({ where: { id: churchId } });

  // Same gap already fixed on the deposit detail page: FinixFundingTransferAttempt
  // rows frequently have bankName/bankAccountLast4 null (Finix's funding-transfer
  // payload doesn't always carry it, and older onboarding-sourced accounts were
  // never backfilled into OrganizationBankAccount either). Resolved once for the
  // whole org rather than per row — every deposit here pays out to the same
  // organization's account regardless of which specific row is missing the field.
  const orgBankAccount = await resolveActiveBankAccount(churchId);

  // Same gap: Finix's real FUNDING_TRANSFER_ATTEMPT webhook payload never
  // carries a payment/transfer count field, so paymentCount is always
  // null — confirmed via repo-wide search, nothing ever writes to it. A
  // deposit links to exactly one settlement (finixSettlementId), and that
  // settlement's own transactionCount is already correctly populated
  // (syncSettlements.ts), so it's a real, already-known substitute rather
  // than a guess.
  const settlementIds = deposits.map((d) => d.finixSettlementId).filter((id): id is string => Boolean(id));
  const settlementsForDeposits = settlementIds.length
    ? await prisma.finixSettlement.findMany({
        where: { finixSettlementId: { in: settlementIds }, churchId },
        select: { finixSettlementId: true, transactionCount: true },
      })
    : [];
  const transactionCountBySettlementId = new Map(settlementsForDeposits.map((s) => [s.finixSettlementId, s.transactionCount]));

  const rows = deposits.filter((d) => {
    if (amount) {
      const cents = Math.round(parseFloat(amount) * 100);
      if (!Number.isNaN(cents) && d.amountCents !== cents) return false;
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
          parent={{ label: "Money", href: "/merchant/transactions/payments" }}
          current="Deposits"
          title="Deposits"
          subtitle="Payouts sent to your bank account."
          actions={
            <>
        <PinButton />
            </>
          }
        />
      </div>

      <DepositFilterBar exportHref="/api/merchant/transactions/deposits/export" />

      <div className="flex items-start gap-6">
        <div className="flex-1 min-w-0 wgc-card overflow-x-auto">
          {rows.length === 0 ? (
            <EmptyState icon={<PiggyBank className="h-5 w-5" />} title="No deposits yet" body="Deposits to your bank account will show here as settled funds are sent." />
          ) : (
            <table className="wgc-table min-w-[1300px]">
              <thead>
                <tr>
                  <th>ID</th>
                  {visibleCols.has("created") && <th>Created (CDT)</th>}
                  {visibleCols.has("organization") && <th>Organization</th>}
                  {visibleCols.has("amount") && <th className="text-right">Deposit Amount</th>}
                  {visibleCols.has("bankAccount") && <th>Bank Account</th>}
                  {visibleCols.has("state") && <th>Deposit State</th>}
                  {visibleCols.has("fundingSpeed") && <th>Funding Speed</th>}
                  {visibleCols.has("settlementCount") && <th className="text-right">Settlement Count</th>}
                  {visibleCols.has("paymentCount") && <th className="text-right">Payment Count</th>}
                  {visibleCols.has("netAmount") && <th className="text-right">Net Amount</th>}
                  {visibleCols.has("updated") && <th>Updated (CDT)</th>}
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => {
                  const isSelected = id === d.finixFundingTransferAttemptId;
                  const displayState = (d.state || "").toUpperCase();
                  return (
                    <ClickableTableRow
                      key={d.id}
                      id={d.finixFundingTransferAttemptId}
                      className={isSelected ? "bg-indigo-50" : ""}
                    >
                      <td>
                        <CopyableIdBadge id={d.finixFundingTransferAttemptId} />
                      </td>
                      {visibleCols.has("created") && (
                        <td>
                          <StackedDateTime date={d.createdAtFinix} />
                        </td>
                      )}
                      {visibleCols.has("organization") && (
                        <td className="text-slate-700">{church?.name || "—"}</td>
                      )}
                      {visibleCols.has("amount") && (
                        <td className="text-right">
                          <span className="font-bold text-slate-900">{formatCents(d.amountCents ?? 0)}</span>{" "}
                          <span className="text-xs text-slate-400">{d.currency || "USD"}</span>
                        </td>
                      )}
                      {visibleCols.has("bankAccount") && (
                        <td>
                          <div className="flex items-center gap-2">
                            <Landmark className="w-4 h-4 text-slate-400 shrink-0" />
                            <div>
                              <p className="text-slate-700">
                                {d.bankName || orgBankAccount?.bankName ? `${d.bankName || orgBankAccount?.bankName} ` : ""}••••{d.bankAccountLast4 || orgBankAccount?.last4 || "----"}
                              </p>
                            </div>
                          </div>
                        </td>
                      )}
                      {visibleCols.has("state") && (
                        <td>
                          <StateBadge state={displayState} />
                          {d.failureCode && <p className="text-xs text-red-500 mt-0.5">{d.failureCode}</p>}
                        </td>
                      )}
                      {visibleCols.has("fundingSpeed") && (
                        <td className="text-slate-700">{formatFundingSpeed(d.fundingSpeed)}</td>
                      )}
                      {visibleCols.has("settlementCount") && (
                        <td className="text-right text-slate-700">
                          {d.settlementCount ?? (d.finixSettlementId ? 1 : 0)}
                        </td>
                      )}
                      {visibleCols.has("paymentCount") && (
                        <td className="text-right text-slate-700">
                          {d.paymentCount ?? (d.finixSettlementId ? transactionCountBySettlementId.get(d.finixSettlementId) ?? "—" : "—")}
                        </td>
                      )}
                      {visibleCols.has("netAmount") && (
                        <td className="text-right">
                          <span className="font-bold text-slate-900">
                            {formatCents(d.netAmountCents ?? d.amountCents ?? 0)}
                          </span>{" "}
                          <span className="text-xs text-slate-400">{d.currency || "USD"}</span>
                        </td>
                      )}
                      {visibleCols.has("updated") && (
                        <td>
                          <StackedDateTime date={d.updatedAtFinix} />
                        </td>
                      )}
                      <td>
                        <DepositRowActions depositId={d.finixFundingTransferAttemptId} settlementId={d.finixSettlementId} />
                      </td>
                    </ClickableTableRow>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {id && <DepositDetailPanel depositId={id} churchId={churchId} canExport={getSettlementPermissions(session.role).canExport} />}
      </div>
    </div>
  );
}
