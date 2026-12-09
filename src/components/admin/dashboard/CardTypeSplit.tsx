import { formatCents } from "@/components/merchant/reporting/overview/format";
import type { CardTypeSplitRow } from "@/lib/admin/cardTypeSplit";

export default function CardTypeSplit({ rows }: { rows: CardTypeSplitRow[] }) {
  return (
    <dl className="space-y-2 border-t border-slate-100 pt-3 text-xs" aria-label="Card payments by card type">
      {rows.map((r) => (
        <div key={r.key}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <dt className="font-semibold text-slate-700">{r.label}</dt>
            <dd className="font-bold tabular-nums text-slate-900">{formatCents(r.amountCents)}</dd>
          </div>
          <dd className="text-slate-500">
            {r.percent}% of card · {r.count.toLocaleString("en-US")} payment{r.count === 1 ? "" : "s"}
          </dd>
        </div>
      ))}
    </dl>
  );
}
