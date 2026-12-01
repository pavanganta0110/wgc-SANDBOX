import type { SummarySection } from "@/lib/partners/applicationSummary";

/** What the administrator submitted, read-only. Sensitive items are never in it (see applicationSummary). */
export default function ApplicationSummary({ sections }: { sections: SummarySection[] }) {
  if (sections.length === 0) return null;
  return (
    <details className="w-full text-left mt-6 border border-slate-200 rounded-xl bg-white">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-800">What you submitted</summary>
      <div className="px-4 pb-4 space-y-4">
        {sections.map((s) => (
          <div key={s.title}>
            <h3 className="text-xs uppercase tracking-wide text-slate-500 mb-1">{s.title}</h3>
            <dl className="text-sm space-y-1">
              {s.rows.map((r, i) => (
                <div key={`${r.label}-${i}`} className="flex gap-3">
                  <dt className="w-32 shrink-0 text-slate-500">{r.label}</dt>
                  <dd className="text-slate-900 break-words">{r.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </details>
  );
}
