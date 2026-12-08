import Card from "@/components/merchant/reporting/overview/Card";
import { formatCents } from "@/components/merchant/reporting/overview/format";
import type { MonthRow } from "./MonthlyVolume";

/** The last 12 months as numbers, newest first. Months are UTC. */
export default function MonthlyTransactions({ rows }: { rows: MonthRow[] }) {
  return (
    <Card title="Transactions by month" subtitle="Successful charges, all organizations">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th className="py-2 font-semibold">Month</th>
              <th className="py-2 text-right font-semibold">Transactions</th>
              <th className="py-2 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {[...rows].reverse().map((r) => (
              <tr key={r.month} className="border-b border-slate-100 last:border-0">
                <td className="py-2 text-slate-700">{r.month}</td>
                <td className="py-2 text-right tabular-nums text-slate-900">{r.count.toLocaleString("en-US")}</td>
                <td className="py-2 text-right font-semibold tabular-nums text-slate-900">{formatCents(r.cardCents + r.achCents + r.otherCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
