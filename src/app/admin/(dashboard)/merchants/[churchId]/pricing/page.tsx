import { notFound, redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { formatCents } from "@/lib/format";
import { formatDateTimeCDT } from "@/lib/formatDateTimeCDT";
import MerchantPricingForm from "@/components/admin/MerchantPricingForm";
import { DEFAULT_RATES, parseFeeRates, RATE_FIELDS } from "@/lib/giving/feeRates";
import { getFeeRates } from "@/lib/giving/merchantRates";
import { earliestIncreaseDate, noticeDays } from "@/lib/giving/merchantPricing";

export const dynamic = "force-dynamic";

const show = (kind: "percent" | "cents", value: number) => (kind === "percent" ? `${value / 100}%` : `${value}¢`);

export default async function MerchantPricingPage({ params }: { params: Promise<{ churchId: string }> }) {
  if (!(await getAdminSession())) redirect("/admin/login");
  const { churchId } = await params;
  const church = await prisma.church.findUnique({ where: { id: churchId }, select: { id: true } });
  if (!church) notFound();

  const now = new Date();
  const [current, history, fees, collections] = await Promise.all([
    getFeeRates(churchId, now),
    prisma.merchantPricing.findMany({ where: { churchId }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.finixFee.findMany({ where: { churchId }, orderBy: { createdAt: "desc" }, take: 15 }),
    prisma.recurringCoveredFee.findMany({ where: { churchId }, orderBy: { createdAt: "desc" }, take: 15 }),
  ]);
  const scheduled = history.find((row) => !row.cancelledAt && row.effectiveAt > now);
  const inForce = history
    .filter((row) => !row.cancelledAt && row.effectiveAt <= now)
    .sort((a, b) => b.effectiveAt.getTime() - a.effectiveAt.getTime() || b.createdAt.getTime() - a.createdAt.getTime())[0];
  const custom = RATE_FIELDS.some((f) => current[f.key] !== DEFAULT_RATES[f.key]);

  const changed = (json: unknown) => {
    const parsed = parseFeeRates(json);
    if ("error" in parsed) return "unreadable";
    const own = RATE_FIELDS.filter((f) => parsed.rates[f.key] !== DEFAULT_RATES[f.key]);
    return own.length ? own.map((f) => `${f.group} · ${f.label}: ${show(f.kind, parsed.rates[f.key])}`).join("; ") : "Standard rates";
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-medium">Pricing</h2>
        <p className="mt-1 text-sm text-gray-500">What this organization is charged today: {custom ? "its own rates" : "standard rates"}.</p>
      </div>

      {noticeDays() < 30 && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Testing: the notice period for a higher fee is set to {noticeDays()} days here. Live always needs 30.</p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {(["One-time", "Monthly and other recurring"] as const).map((group) => (
          <div key={group} className="rounded-xl border border-gray-200 bg-white p-5">
            <h3 className="mb-2 text-sm font-semibold">{group}</h3>
            <dl className="text-sm">
              {RATE_FIELDS.filter((f) => f.group === group).map((f) => (
                <div key={f.key} className="flex justify-between border-t border-gray-100 py-1">
                  <dt className="text-gray-600">{f.label}</dt>
                  <dd className="font-semibold">{show(f.kind, current[f.key])}{current[f.key] !== DEFAULT_RATES[f.key] && <span className="ml-2 text-xs font-normal text-indigo-600">standard {show(f.kind, DEFAULT_RATES[f.key])}</span>}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>

      {scheduled && (
        <p className="rounded-lg bg-indigo-50 p-3 text-sm text-indigo-900">Scheduled to start {formatDateTimeCDT(scheduled.effectiveAt)}: {changed(scheduled.ratesJson)}</p>
      )}
      {inForce?.finixError && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">Finix was not updated for the current rates: {inForce.finixError}</p>}

      <MerchantPricingForm key={inForce?.id ?? "standard"} churchId={churchId} current={current} hasScheduled={Boolean(scheduled)} earliestIncrease={earliestIncreaseDate(now)} noticeDays={noticeDays()} />

      <Section title="History" empty="No changes yet. This organization has always been on standard rates." rows={history.map((row) => [
        formatDateTimeCDT(row.createdAt),
        row.createdByEmail ?? row.createdByUserId,
        `${row.cancelledAt ? "Cancelled" : row.effectiveAt > now ? "Starts" : "Started"} ${formatDateTimeCDT(row.effectiveAt)}`,
        changed(row.ratesJson),
        [row.note, row.finixFeeProfileId && `Finix ${row.finixFeeProfileId}`].filter(Boolean).join(" · "),
      ])} />

      <Section title="Fees Finix billed recently" empty="No fees synced yet." rows={fees.map((fee) => [
        formatDateTimeCDT(fee.createdAt), fee.feeType ?? "—", fee.linkedToId ?? "—", fee.amountCents == null ? "—" : formatCents(fee.amountCents),
      ])} />

      <Section title="Donor-covered differences collected on monthly gifts" empty="None yet." rows={collections.map((c) => [
        formatDateTimeCDT(c.createdAt), c.status, c.finixTransferId, formatCents(c.amountCents), c.error ?? "",
      ])} />
    </div>
  );
}

function Section({ title, rows, empty }: { title: string; rows: string[][]; empty: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      {rows.length === 0 ? <p className="text-sm text-gray-500">{empty}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <tbody>{rows.map((row, i) => <tr key={i} className="border-t border-gray-100">{row.map((cell, j) => <td key={j} className="py-1 pr-4 align-top">{cell}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
