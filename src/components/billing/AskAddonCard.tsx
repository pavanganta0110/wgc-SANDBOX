"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { Check, Sparkles } from "lucide-react";
import type { AskAddonCardData } from "@/lib/billing/aiAddonCard";
import { mountFinixPaymentForm } from "@/lib/finix/tokenize";
import type { FinixPaymentFormInstance } from "@/lib/finix/fraudSession";

const APPLICATION_ID = process.env.NEXT_PUBLIC_FINIX_APPLICATION_ID || "";

const BENEFITS = [
  "Ask about giving, donors, funds and deposits in plain words",
  "Type or speak your question",
  "Record a cash or check gift, then confirm it",
  "Check your year-end giving statements",
];

const longDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const price = (cents: number) => `$${(cents / 100).toFixed(2).replace(/\.00$/, "")}`;

export default function AskAddonCard({ data }: { data: AskAddonCardData }) {
  const router = useRouter();
  const [agreed, setAgreed] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const monthly = price(data.monthlyCents);
  const [formReady, setFormReady] = useState(false);
  const formRef = useRef<FinixPaymentFormInstance | null>(null);

  // No card on file yet: show Finix's secure card form (the card never touches our server).
  useEffect(() => {
    if (!data.canAddCard || data.subscribed) return;
    let cancelled = false;
    mountFinixPaymentForm("ask-wgc-card-form", APPLICATION_ID, { paymentMethods: ["card"], showAddress: false })
      .then((instance) => {
        if (cancelled) return;
        formRef.current = instance;
        setFormReady(true);
      })
      .catch(() => toast.error("Could not load the secure card form. Please refresh and try again."));
    return () => {
      cancelled = true;
    };
  }, [data.canAddCard, data.subscribed]);

  const saveCard = () => {
    if (!formRef.current || !formReady) return toast.error("The card form is still loading. Please wait a moment.");
    setBusy(true);
    formRef.current.submit(async (error, response) => {
      if (error || !response?.data?.id) {
        toast.error("Could not process those card details. Please check them and try again.");
        setBusy(false);
        return;
      }
      try {
        const res = await fetch("/api/merchant/ai-addon", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cardToken: response.data.id }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Could not save the card. Please try again.");
        toast.success("Card saved. Now you can add Ask WGC.");
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not save the card. Please try again.");
      } finally {
        setBusy(false);
      }
    });
  };

  const send = async (method: "POST" | "DELETE", done: string) => {
    setBusy(true);
    try {
      const res = await fetch("/api/merchant/ai-addon", {
        method,
        headers: { "Content-Type": "application/json" },
        body: method === "POST" ? JSON.stringify({ agreed: true }) : undefined,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Something went wrong. Please try again.");
      toast.success(done);
      setConfirmingCancel(false);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section id="ask-wgc" aria-labelledby="ask-wgc-title" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm mb-6">
      <div className="flex flex-wrap items-center justify-between gap-4 bg-wgc-navy-950 px-6 py-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-wgc-gold-500">
            <Sparkles className="h-5 w-5 text-wgc-navy-950" aria-hidden="true" />
          </div>
          <div>
            <h3 id="ask-wgc-title" className="text-base font-bold text-white">Ask WGC</h3>
            <p className="text-xs text-slate-300 mt-0.5">The assistant built into your dashboard. Just ask.{data.partnerName ? ` Optional, and billed to your organization separately from the plan ${data.partnerName} pays for.` : ""}</p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-2xl font-bold tracking-tight text-white">
            {monthly}
            <span className="text-sm font-semibold text-slate-300">/month</span>
          </p>
          {data.subscribed && (
            <span className={`inline-block mt-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${data.pastDue ? "bg-amber-400 text-amber-950" : "bg-emerald-400 text-emerald-950"}`}>
              {data.pastDue ? "Payment failed" : "Active"}
            </span>
          )}
          {data.cancelledUntil && (
            <span className="inline-block mt-1 rounded-full bg-amber-400 px-2.5 py-0.5 text-[11px] font-bold text-amber-950">Cancelled</span>
          )}
        </div>
      </div>

      <div className="px-6 py-5">
        {data.subscribed ? (
          <>
            <p className="text-sm text-slate-600">
              {data.pastDue
                ? data.hasAccess
                  ? "Your last payment didn't go through. Please update your payment method to keep Ask WGC."
                  : "Your payment didn't go through, so Ask WGC is paused. Please contact support@wgcpayments.com."
                : data.freeUntil
                  ? `Free until ${longDate(data.freeUntil)}. Then ${monthly} a month${data.paymentLabel ? ` to your ${data.paymentLabel}` : ""}, unless you cancel before then.`
                  : `${monthly} is charged every month${data.paymentLabel ? ` to your ${data.paymentLabel}` : ""}.`}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {data.hasAccess && (
                <Link href="/merchant/ask" className="rounded-xl bg-wgc-navy-950 px-4 py-2.5 text-sm font-bold text-white hover:bg-wgc-navy-900">
                  Open Ask WGC
                </Link>
              )}
              {data.canCancel && !confirmingCancel && (
                <button type="button" onClick={() => setConfirmingCancel(true)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">
                  Cancel add-on
                </button>
              )}
            </div>
            {confirmingCancel && (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4">
                <p className="text-sm text-red-800">Cancel Ask WGC? You won&rsquo;t be charged again, and it keeps working until the end of the time you already have.</p>
                <div className="mt-3 flex gap-3">
                  <button type="button" disabled={busy} onClick={() => send("DELETE", "Ask WGC is cancelled.")} className="rounded-lg bg-red-600 px-3.5 py-2 text-sm font-bold text-white disabled:opacity-50">
                    {busy ? "Cancelling…" : "Yes, cancel"}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirmingCancel(false)} className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-600">
                    Keep it
                  </button>
                </div>
              </div>
            )}
          </>
        ) : data.cancelledUntil ? (
          <>
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              Ask WGC is cancelled and you won&rsquo;t be charged again. It keeps working until <strong>{longDate(data.cancelledUntil)}</strong>, the end of the time you already have. You can add it again after that date.
            </p>
            {data.hasAccess && (
              <Link href="/merchant/ask" className="mt-4 inline-block rounded-xl bg-wgc-navy-950 px-4 py-2.5 text-sm font-bold text-white hover:bg-wgc-navy-900">
                Open Ask WGC
              </Link>
            )}
          </>
        ) : (
          <>
            <ul className="grid gap-2 sm:grid-cols-2">
              {BENEFITS.map((benefit) => (
                <li key={benefit} className="flex items-start gap-2 text-sm text-slate-700">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />
                  {benefit}
                </li>
              ))}
            </ul>
            {!data.canSubscribe ? (
              <p className="mt-5 text-sm text-slate-500">Only your organization owner can add Ask WGC.</p>
            ) : !data.paymentLabel ? (
              data.canAddCard ? (
                <div className="mt-5 border-t border-slate-100 pt-4">
                  <p className="text-sm font-semibold text-slate-800">Add a card to pay for Ask WGC</p>
                  <p className="mt-1 text-xs text-slate-500">You&rsquo;ll confirm the monthly charge on the next step. Nothing is charged yet.</p>
                  <div id="ask-wgc-card-form" className="mt-3 max-w-md" />
                  <button
                    type="button"
                    disabled={!formReady || busy}
                    onClick={saveCard}
                    className="mt-4 rounded-xl bg-wgc-navy-950 px-5 py-2.5 text-sm font-bold text-white hover:bg-wgc-navy-900 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy ? "Saving…" : "Save card"}
                  </button>
                </div>
              ) : (
                <p className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                  To add Ask WGC you need a card on file. Contact support@wgcpayments.com and we&rsquo;ll help.
                </p>
              )
            ) : (
              <div className="mt-5 border-t border-slate-100 pt-4">
                <label className="flex items-start gap-2.5 text-sm text-slate-600">
                  <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />
                  <span>
                    {data.trialDays > 0 ? (
                      <>
                        I agree to try Ask WGC free for {data.trialDays} days, then be charged <strong className="text-slate-900">{monthly} every month</strong> to my {data.paymentLabel} until I cancel, and to the{" "}
                      </>
                    ) : (
                      <>
                        I agree to be charged <strong className="text-slate-900">{monthly} every month</strong> to my {data.paymentLabel} until I cancel, and to the{" "}
                      </>
                    )}
                    <Link href="/legal/terms#ask-wgc" target="_blank" className="text-blue-600 hover:underline">
                      Ask WGC terms
                    </Link>
                    .
                  </span>
                </label>
                <button
                  type="button"
                  disabled={!agreed || busy}
                  onClick={() => send("POST", "Ask WGC is ready to use.")}
                  className="mt-4 rounded-xl bg-wgc-gold-500 px-5 py-2.5 text-sm font-bold text-wgc-navy-950 hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy ? "Adding…" : data.trialDays > 0 ? `Start ${data.trialDays} days free` : `Add Ask WGC for ${monthly}/month`}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
