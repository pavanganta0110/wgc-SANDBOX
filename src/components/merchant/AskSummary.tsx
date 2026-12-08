"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Banknote, HandCoins, Repeat, UserPlus, type LucideIcon } from "lucide-react";
import type { SummaryCard } from "@/lib/ai/dailySummary";

const ICONS: Record<SummaryCard["id"], LucideIcon> = { received: HandCoins, recurring: Repeat, failed: AlertTriangle, donors: UserPlus, deposit: Banknote };
const TONES: Record<SummaryCard["tone"], string> = { plain: "bg-slate-100 text-slate-600", good: "bg-emerald-50 text-emerald-600", attention: "bg-amber-50 text-amber-600" };

/** "At a glance", each card opening the screen where it can be dealt with. */
export default function AskSummary({ panel, onNavigate }: { panel: boolean; onNavigate?: () => void }) {
  const [cards, setCards] = useState<SummaryCard[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/merchant/ask/summary")
      .then((res) => (res.ok ? res.json() : { cards: [] }))
      .then((data) => !cancelled && setCards(data.cards ?? []))
      .catch(() => !cancelled && setCards([]));
    return () => {
      cancelled = true;
    };
  }, []);

  if (cards?.length === 0) return null;
  const grid = `grid w-full ${panel ? "grid-cols-1 gap-2" : "grid-cols-2 gap-3 lg:grid-cols-3"}`;
  const cardBox = "border border-slate-200 bg-white shadow-sm transition hover:border-[color:var(--brand-primary,#818cf8)] hover:shadow-md motion-safe:animate-[ask-in_0.3s_ease-out]";

  return (
    <section aria-label="At a glance" className="w-full text-left">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">At a glance</h3>
      {cards === null ? (
        <div className={grid} aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className={`${panel ? "h-14 rounded-xl" : "h-28 rounded-2xl"} border border-slate-200 bg-white motion-safe:animate-pulse`} />
          ))}
        </div>
      ) : (
        <div className={grid}>
          {cards.map((card) => {
            const Icon = ICONS[card.id];
            const detailColor = card.tone === "attention" ? "text-amber-700" : "text-slate-500";
            // The side panel is narrow: one row per card, so all of them fit.
            if (panel) {
              return (
                <Link key={card.id} href={card.href} onClick={onNavigate} className={`flex min-w-0 items-center gap-3 rounded-xl px-3 py-2 ${cardBox}`}>
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${TONES[card.tone]}`}>
                    <Icon aria-hidden="true" className="h-4 w-4" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-xs text-slate-600">{card.label}</span>
                    <span className={`text-xs ${detailColor}`}>{card.detail}</span>
                  </span>
                  <span className="shrink-0 text-sm font-bold text-slate-900">{card.value}</span>
                </Link>
              );
            }
            return (
              <Link
                key={card.id}
                href={card.href}
                onClick={onNavigate}
                className={`group flex min-w-0 flex-col gap-1 rounded-2xl p-4 ${cardBox}`}
              >
                <span className="flex items-center justify-between">
                  <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${TONES[card.tone]}`}>
                    <Icon aria-hidden="true" className="h-4 w-4" />
                  </span>
                  <ArrowRight aria-hidden="true" className="h-4 w-4 text-slate-300 transition group-hover:text-slate-600" />
                </span>
                <span className="mt-1 text-xs text-slate-500">{card.label}</span>
                <span className="break-words text-lg font-bold leading-tight text-slate-900">{card.value}</span>
                <span className={`text-xs ${detailColor}`}>{card.detail}</span>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
