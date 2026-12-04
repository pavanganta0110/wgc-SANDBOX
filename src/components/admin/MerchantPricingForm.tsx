"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { calculateWgcFeeAmounts, FeeCalculationInput } from "@/lib/giving/feeCalculator";
import { FeeRates, parseFeeRates, RATE_FIELDS, raisedRates, RateKey } from "@/lib/giving/feeRates";

type Change = { field: string; from: number | null; to: number };
type FinixCheck = { sourceFeeProfileId: string; ownFeeProfile: boolean; changes: Change[]; upToDate: boolean; raises: boolean; blocked: string | null };

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const show = (key: RateKey, value: number) => (RATE_FIELDS.find((f) => f.key === key)!.kind === "percent" ? `${value / 100}%` : `${value}¢`);

const EXAMPLES: { label: string; input: Omit<FeeCalculationInput, "donationAmountCents" | "rates"> }[] = [
  { label: "One-time Visa, organization pays", input: { paymentMethod: "CARD", cardBrand: "VISA", donorCoversFee: false } },
  { label: "One-time Mastercard, organization pays", input: { paymentMethod: "CARD", cardBrand: "MASTERCARD", donorCoversFee: false } },
  { label: "One-time Amex, organization pays", input: { paymentMethod: "CARD", cardBrand: "AMEX", donorCoversFee: false } },
  { label: "One-time bank, organization pays", input: { paymentMethod: "ACH", donorCoversFee: false } },
  { label: "One-time Visa, donor covers", input: { paymentMethod: "CARD", cardBrand: "VISA", donorCoversFee: true } },
  { label: "One-time Mastercard, donor covers", input: { paymentMethod: "CARD", cardBrand: "MASTERCARD", donorCoversFee: true } },
  { label: "One-time Amex, donor covers", input: { paymentMethod: "CARD", cardBrand: "AMEX", donorCoversFee: true } },
  { label: "One-time bank, donor covers", input: { paymentMethod: "ACH", donorCoversFee: true } },
  { label: "Monthly card, organization pays", input: { paymentMethod: "CARD", donorCoversFee: false, isRecurring: true } },
  { label: "Monthly card, donor covers (new gifts)", input: { paymentMethod: "CARD", donorCoversFee: true, isRecurring: true } },
  { label: "Monthly bank, organization pays", input: { paymentMethod: "ACH", donorCoversFee: false, isRecurring: true } },
];

function example(rates: FeeRates, input: (typeof EXAMPLES)[number]["input"]) {
  const r = calculateWgcFeeAmounts({ ...input, donationAmountCents: 10000, rates });
  return input.donorCoversFee ? `donor pays ${money(r.amountToChargeCents)}` : `organization gets ${money(10000 - r.expectedFeeCents)}`;
}

function toText(rates: FeeRates) {
  return Object.fromEntries(RATE_FIELDS.map((f) => [f.key, String(f.kind === "percent" ? rates[f.key] / 100 : rates[f.key])])) as Record<RateKey, string>;
}

function fromText(text: Record<RateKey, string>) {
  const values: Record<string, number> = {};
  for (const f of RATE_FIELDS) {
    const t = text[f.key].trim();
    const ok = f.kind === "percent" ? /^\d+(\.\d{1,2})?$/.test(t) : /^\d+$/.test(t);
    values[f.key] = ok ? Math.round(Number(t) * (f.kind === "percent" ? 100 : 1)) : Number.NaN;
  }
  return parseFeeRates(values);
}

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Request failed");
  return json;
}

export default function MerchantPricingForm({ churchId, current, hasScheduled, earliestIncrease, noticeDays }: { churchId: string; current: FeeRates; hasScheduled: boolean; earliestIncrease: string; noticeDays: number }) {
  const router = useRouter();
  const [text, setText] = useState(() => toText(current));
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [baseId, setBaseId] = useState("");
  const [review, setReview] = useState<FeeRates | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [finix, setFinix] = useState<FinixCheck | null>(null);
  const [noticeGiven, setNoticeGiven] = useState(false);
  const url = `/api/admin/merchants/${churchId}/pricing`;

  async function run(work: () => Promise<string | void>) {
    setBusy(true);
    setMessage(null);
    try {
      const done = await work();
      if (done) setMessage({ ok: true, text: done });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Request failed" });
    } finally {
      setBusy(false);
    }
  }

  function openReview() {
    const parsed = fromText(text);
    if ("error" in parsed) return setMessage({ ok: false, text: parsed.error });
    const raised = raisedRates(current, parsed.rates);
    if (noticeDays && raised.length && (!date || date < earliestIncrease)) {
      setDate(earliestIncrease);
      setMessage({ ok: false, text: `A higher fee needs ${noticeDays} days' notice, so the start date was set to ${earliestIncrease}. Review again.` });
      return;
    }
    setMessage(null);
    setReview(parsed.rates);
  }

  const save = () =>
    run(async () => {
      const result = await send(url, "POST", { rates: review, effectiveDate: date || null, note, baseFeeProfileId: baseId, confirm: true });
      setReview(null);
      router.refresh();
      if (result.finix?.outcome === "failed") throw new Error(`Saved, but Finix was not updated: ${result.finix.error}`);
      return result.finix?.outcome === "applied" ? "Saved, and Finix now has the new recurring price." : "Saved.";
    });

  const input = "w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm";
  const primary = "rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
  const secondary = "rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 disabled:opacity-50";

  return (
    <div className="space-y-6">
      {message && <p role="status" className={`rounded-lg p-3 text-sm ${message.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`}>{message.text}</p>}

      {!review ? (
        <div className="space-y-5 rounded-xl border border-gray-200 bg-white p-5">
          <h3 className="text-sm font-semibold">Change rates</h3>
          {(["One-time", "Monthly and other recurring"] as const).map((group) => (
            <fieldset key={group}>
              <legend className="mb-2 text-xs font-bold uppercase tracking-wide text-gray-500">{group}</legend>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {RATE_FIELDS.filter((f) => f.group === group).map((f) => (
                  <label key={f.key} className="text-xs text-gray-600">
                    {f.label}
                    <input className={`${input} mt-1`} inputMode="decimal" value={text[f.key]} onChange={(e) => setText({ ...text, [f.key]: e.target.value })} />
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs text-gray-600">Start date (empty = now)
              <input type="date" className={`${input} mt-1`} value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="text-xs text-gray-600">Note
              <input className={`${input} mt-1`} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <label className="text-xs text-gray-600">Shared Finix fee profile ID (only if asked for)
              <input className={`${input} mt-1`} value={baseId} onChange={(e) => setBaseId(e.target.value.trim())} />
            </label>
          </div>
          <button type="button" className={primary} disabled={busy} onClick={openReview}>Review change</button>
        </div>
      ) : (
        <div className="space-y-4 rounded-xl border-2 border-indigo-300 bg-white p-5">
          <h3 className="text-sm font-semibold">Confirm: starts {date || "now"}</h3>
          <ul className="text-sm">
            {RATE_FIELDS.filter((f) => review[f.key] !== current[f.key]).map((f) => (
              <li key={f.key}>{f.group} · {f.label}: {show(f.key, current[f.key])} → <strong>{show(f.key, review[f.key])}</strong>{review[f.key] > current[f.key] ? " (increase)" : ""}</li>
            ))}
            {RATE_FIELDS.every((f) => review[f.key] === current[f.key]) && <li>Keeps today&apos;s rates{hasScheduled ? " and cancels the scheduled change" : ""}.</li>}
          </ul>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr className="text-xs text-gray-500"><th className="py-1">On a $100 gift</th><th>Today</th><th>After</th></tr></thead>
              <tbody>
                {EXAMPLES.map((e) => {
                  const before = example(current, e.input);
                  const after = example(review, e.input);
                  return <tr key={e.label} className="border-t border-gray-100"><td className="py-1">{e.label}</td><td>{before}</td><td className={before !== after ? "font-semibold" : ""}>{after}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-500">Monthly donors who already cover the fee keep their amount. A new monthly organization-paid price applies to existing monthly gifts from their next charge.</p>
          <div className="flex gap-3">
            <button type="button" className={primary} disabled={busy} onClick={save}>{busy ? "Saving…" : "Confirm and save"}</button>
            <button type="button" className={secondary} disabled={busy} onClick={() => setReview(null)}>Back</button>
          </div>
        </div>
      )}

      {hasScheduled && (
        <button type="button" className={secondary} disabled={busy} onClick={() => run(async () => { await send(url, "DELETE"); router.refresh(); return "Scheduled change cancelled."; })}>
          Cancel scheduled change
        </button>
      )}

      <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-5">
        <h3 className="text-sm font-semibold">Recurring price in Finix</h3>
        <p className="text-xs text-gray-500">Finix charges monthly gifts from this merchant&apos;s fee profile. Check what it charges now against the rates in force.</p>
        <button type="button" className={secondary} disabled={busy} onClick={() => run(async () => { setNoticeGiven(false); setFinix(null); setFinix(await send(`${url}/finix`, "POST", { action: "check", baseFeeProfileId: baseId })); })}>
          Check Finix
        </button>
        {finix && (
          <div className="space-y-2 text-sm">
            <p>Fee profile {finix.sourceFeeProfileId} ({finix.ownFeeProfile ? "this merchant's own" : "shared"})</p>
            <ul>{finix.changes.map((c) => <li key={c.field}>{c.field}: {c.from ?? "not set"} → {c.to}</li>)}</ul>
            {finix.upToDate && <p className="text-green-700">Finix already charges this.</p>}
            {finix.blocked && <p className="text-red-700">{finix.blocked}</p>}
            {!finix.upToDate && !finix.blocked && (
              <>
                {finix.raises && noticeDays > 0 && (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={noticeGiven} onChange={(e) => setNoticeGiven(e.target.checked)} />
                    This raises the fee. The organization was given {noticeDays} days&apos; notice.
                  </label>
                )}
                <button type="button" className={primary} disabled={busy || (finix.raises && noticeDays > 0 && !noticeGiven)}
                  onClick={() => run(async () => { await send(`${url}/finix`, "POST", { action: "apply", confirm: true, noticeGiven, baseFeeProfileId: baseId, expected: finix.changes }); setFinix(null); router.refresh(); return "Finix updated."; })}>
                  Update Finix
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
