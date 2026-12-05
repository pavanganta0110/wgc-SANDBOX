import { ShieldCheck } from "lucide-react";
import EmptyState from "@/components/merchant/reporting/ui/EmptyState";
import PageHeader from "@/components/merchant/reporting/ui/PageHeader";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { formatCents } from "@/lib/format";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { resolveDateRange } from "@/lib/dateRangePresets";
import CopyableIdBadge from "@/components/merchant/CopyableIdBadge";
import ClickableTableRow from "@/components/merchant/ClickableTableRow";
import StateBadge from "@/components/merchant/StateBadge";
import { formatPersonName } from "@/lib/formatPersonName";
import AuthorizationDetailPanel from "@/components/merchant/AuthorizationDetailPanel";
import AuthorizationFilterBar from "@/components/merchant/AuthorizationFilterBar";
import { PinButton } from "@/components/merchant/PaymentDetailActions";
import { resolveAuthorizationEffectiveStatus, isAuthorizationCaptured } from "@/lib/finix/authorizationStatus";
import { formatDateTimeCDT as formatDateTime } from "@/lib/formatDateTimeCDT";
import { getAuthorizationPermissions } from "@/lib/finix/authorizationPermissions";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { isAuthError } from "@/lib/auth/errors";
import { getPaymentWording } from "@/lib/settings/paymentWording";
import { allowedAsViewed } from "@/lib/auth/pageAccess";

const STATES = ["CAPTURED", "SUCCEEDED", "VOIDED", "EXPIRED", "PENDING", "FAILED"];

export default async function AuthorizationsListPage({
  searchParams,
}: {
  searchParams: Promise<{
    state?: string;
    range?: string;
    from?: string;
    to?: string;
    buyer?: string;
    last4?: string;
    org?: string;
    captured?: string;
    id?: string;
  }>;
}) {
  const { pw } = await getPaymentWording();
  // Team-access Checkpoint 4C: this page previously ran on getSession()
  // with no role check at all — any authenticated merchant user, including
  // FUNDRAISER/VIEWER, could view every organization-wide authorization.
  // FinixAuthorization has no attribution field of its own, so per the
  // approved fallback policy this is organization-scope only.
  let auth;
  try {
    auth = await requireMerchantSession();
  } catch (err) {
    if (isAuthError(err)) redirect("/merchant/dashboard");
    throw err;
  }
  const canView = await allowedAsViewed(auth, (a) => getAuthorizationPermissions(a.impersonation ? "owner" : a.rawRole).canView);
  if (!canView) redirect("/merchant/dashboard");
  const permissions = getAuthorizationPermissions(auth.impersonation ? "owner" : auth.rawRole);
  const churchId = auth.churchId;
  const { state, range, from, to, buyer, last4, org, captured, id } = await searchParams;
  const { from: startDate, to: endDate } = resolveDateRange(range, from, to, await getOrgTimeZone(auth.churchId));
  const dateFilter = startDate ? { gte: startDate, ...(endDate ? { lte: endDate } : {}) } : undefined;

  // Effective-status filters (CAPTURED/VOIDED/EXPIRED) are derived, not
  // stored directly — translate them into the underlying DB predicates the
  // resolver relies on, rather than filtering the raw `state` column.
  const isCapturedFilter = state === "CAPTURED";
  const isVoidedFilter = state === "VOIDED";
  const isExpiredFilter = state === "EXPIRED";
  const isRawStateFilter = state && !isCapturedFilter && !isVoidedFilter && !isExpiredFilter;

  const authorizations = await prisma.finixAuthorization.findMany({
    where: {
      churchId,
      ...(isRawStateFilter ? { state } : {}),
      ...(isVoidedFilter ? { isVoid: true, finixTransferId: null } : {}),
      ...(isExpiredFilter ? { expiresAt: { lt: new Date() }, isVoid: { not: true }, finixTransferId: null } : {}),
      ...(isCapturedFilter ? { finixTransferId: { not: null } } : {}),
      ...(captured === "true" && !isCapturedFilter ? { finixTransferId: { not: null } } : {}),
      ...(captured === "false" && !isCapturedFilter ? { finixTransferId: null } : {}),
      ...(dateFilter ? { createdAtFinix: dateFilter } : {}),
    },
    orderBy: { createdAtFinix: "desc" },
    take: 200,
  });

  const church = await prisma.church.findUnique({ where: { id: churchId } });

  const directInstrumentIds = authorizations
    .map((a) => a.finixPaymentInstrumentId)
    .filter((iid): iid is string => Boolean(iid));

  const transferIds = authorizations
    .map((a) => a.finixTransferId)
    .filter((tid): tid is string => Boolean(tid));

  const [directInstruments, transfers] = await Promise.all([
    directInstrumentIds.length
      ? prisma.finixPaymentInstrumentSnapshot.findMany({
          where: { finixPaymentInstrumentId: { in: directInstrumentIds } },
        })
      : [],
    transferIds.length
      ? prisma.finixTransfer.findMany({ where: { finixTransferId: { in: transferIds } } })
      : [],
  ]);

  const instrumentMap = new Map(directInstruments.map((i) => [i.finixPaymentInstrumentId, i]));

  // Fallback: older records synced before finixPaymentInstrumentId was
  // stored directly on the authorization — resolve via the linked transfer.
  const fallbackInstrumentIds = transfers
    .map((t) => t.finixPaymentInstrumentId)
    .filter((iid): iid is string => Boolean(iid) && !instrumentMap.has(iid as string));
  if (fallbackInstrumentIds.length) {
    const fallbacks = await prisma.finixPaymentInstrumentSnapshot.findMany({
      where: { finixPaymentInstrumentId: { in: fallbackInstrumentIds } },
    });
    for (const i of fallbacks) instrumentMap.set(i.finixPaymentInstrumentId, i);
  }
  const transferMap = new Map(transfers.map((t) => [t.finixTransferId, t]));

  const donorIds = [...instrumentMap.values()]
    .map((i) => i.donorId)
    .filter((did): did is string => Boolean(did));
  const donors = donorIds.length
    ? await prisma.donor.findMany({ where: { id: { in: donorIds } } })
    : [];
  const donorMap = new Map(donors.map((d) => [d.id, d]));

  function resolveInstrument(a: (typeof authorizations)[number]) {
    if (a.finixPaymentInstrumentId) return instrumentMap.get(a.finixPaymentInstrumentId) ?? null;
    if (a.finixTransferId) {
      const t = transferMap.get(a.finixTransferId);
      if (t?.finixPaymentInstrumentId) return instrumentMap.get(t.finixPaymentInstrumentId) ?? null;
    }
    return null;
  }

  // Donor name and organization name filters run in memory — the result
  // set is already narrowed to <=200 rows for this church by the query above.
  const rows = authorizations.filter((a) => {
    const instrument = resolveInstrument(a);
    const donor = instrument?.donorId ? donorMap.get(instrument.donorId) : null;

    if (last4) {
      const l4 = instrument?.cardLast4 || instrument?.bankLast4;
      if (l4 !== last4) return false;
    }
    if (buyer) {
      const name = donor?.name || instrument?.accountHolderName || "";
      if (!name.toLowerCase().includes(buyer.toLowerCase())) return false;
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
          current="Authorizations"
          title="Authorizations"
          subtitle="Card and bank authorizations, and whether each one was captured."
          actions={
            <>
        <PinButton />
            </>
          }
        />
      </div>

      <AuthorizationFilterBar
        states={STATES}
        exportHref="/api/merchant/transactions/authorizations/export"
        syncHref="/api/merchant/transactions/authorizations/sync"
      />

      <div className="flex items-start gap-6">
        <div className="flex-1 min-w-0 wgc-card overflow-x-auto">
          {rows.length === 0 ? (
            <EmptyState icon={<ShieldCheck className="h-5 w-5" />} title="No authorizations found" body={'No authorizations match these filters. Use "Sync Authorizations" above to import the latest records.'} />
          ) : (
            <table className="wgc-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Created</th>
                  <th>Organization</th>
                  <th>{pw("Donor")}</th>
                  <th className="text-right">Amount</th>
                  <th>State</th>
                  <th>Payment Instrument</th>
                  <th>Instrument Type</th>
                  <th>Captured Status</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => {
                  const instrument = resolveInstrument(a);
                  const donor = instrument?.donorId ? donorMap.get(instrument.donorId) : null;
                  const effectiveStatus = resolveAuthorizationEffectiveStatus(a);
                  const captured = isAuthorizationCaptured(a);
                  const isSelected = id === a.finixAuthorizationId;

                  return (
                    <ClickableTableRow
                      key={a.id}
                      id={a.finixAuthorizationId}
                      className={isSelected ? "bg-indigo-50" : ""}
                    >
                      <td>
                        <CopyableIdBadge id={a.finixAuthorizationId} />
                      </td>
                      <td className="text-slate-600 whitespace-nowrap">
                        {formatDateTime(a.createdAtFinix)}
                      </td>
                      <td className="text-slate-700">{church?.name || "—"}</td>
                      <td className="text-slate-700">
                        {formatPersonName(donor?.name, instrument?.accountHolderName)}
                      </td>
                      <td className="text-right font-semibold text-slate-900">
                        {formatCents(a.amountCents ?? 0)}
                      </td>
                      <td>
                        <StateBadge state={effectiveStatus} />
                        {a.failureCode && (
                          <p className="text-xs text-slate-400 mt-0.5">{a.failureCode}</p>
                        )}
                      </td>
                      <td className="text-slate-600">
                        {instrument
                          ? `${instrument.cardBrand || "Bank"} •••• ${instrument.cardLast4 || instrument.bankLast4 || "----"}`
                          : "—"}
                      </td>
                      <td className="text-slate-600">
                        {instrument?.paymentMethodType === "BANK_ACCOUNT" || instrument?.bankLast4
                          ? "Bank Account"
                          : instrument
                          ? "Card"
                          : "—"}
                      </td>
                      <td>
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                            captured ? "bg-green-50 text-green-700" : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {captured ? "Captured" : "Not Captured"}
                        </span>
                      </td>
                      <td className="text-slate-500 text-xs whitespace-nowrap">
                        {formatDateTime(a.updatedAtFinix)}
                      </td>
                    </ClickableTableRow>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {id && <AuthorizationDetailPanel authorizationId={id} churchId={churchId} />}
      </div>
    </div>
  );
}
