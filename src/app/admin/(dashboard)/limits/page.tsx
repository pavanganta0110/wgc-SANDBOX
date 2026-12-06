import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth/session";
import {
  LAST_UPDATED,
  HEADLINES,
  CAPACITY,
  EVIDENCE_MEANING,
  LIMIT_GROUPS,
  ENVIRONMENTS,
  TEST_HISTORY,
  OPEN_PROBLEMS,
  COST_TABLE,
  COST_NOTES,
  REPORT_FILES,
  type Evidence,
  type CapacityStatus,
} from "@/lib/platformStatus/data";

export const dynamic = "force-dynamic";

const EVIDENCE_STYLE: Record<Evidence, string> = {
  MEASURED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  CHECKED: "bg-teal-50 text-teal-700 border-teal-200",
  "FROM DOCS": "bg-indigo-50 text-indigo-700 border-indigo-200",
  "FROM CODE": "bg-sky-50 text-sky-700 border-sky-200",
  ESTIMATE: "bg-amber-50 text-amber-700 border-amber-200",
  "NOT TESTED": "bg-slate-100 text-slate-600 border-slate-200",
  UNKNOWN: "bg-slate-100 text-slate-600 border-slate-200",
};

const TONE_STYLE = {
  good: "border-emerald-200 bg-emerald-50",
  bad: "border-red-200 bg-red-50",
  unknown: "border-slate-200 bg-white",
};

const STATUS_STYLE: Record<CapacityStatus, { label: string; className: string }> = {
  first: { label: "Breaks first", className: "bg-red-100 text-red-700" },
  watch: { label: "Watch", className: "bg-amber-100 text-amber-700" },
  ok: { label: "Not the limit", className: "bg-emerald-100 text-emerald-700" },
  unknown: { label: "Unknown", className: "bg-slate-100 text-slate-600" },
};

const SEVERITY_STYLE = { High: "bg-red-100 text-red-700", Medium: "bg-amber-100 text-amber-700", Low: "bg-slate-100 text-slate-600" };

function Tag({ evidence }: { evidence: Evidence }) {
  return <span className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-semibold ${EVIDENCE_STYLE[evidence]}`}>{evidence}</span>;
}

function Section({ title, children, intro }: { title: string; intro?: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-base font-bold text-slate-900">{title}</h2>
      {intro && <p className="mt-1 text-sm text-slate-500">{intro}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

const th = "px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";
const td = "px-4 py-2.5 align-top text-sm text-slate-700";

/**
 * Admin -> Limits & Reports. What the platform can and cannot do right now, with where each number comes from.
 * Content lives in src/lib/platformStatus/data.ts. Read-only, global admins only (same gate as System Health).
 */
export default async function LimitsAndReportsPage() {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");

  const deployed = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8);

  return (
    <div className="max-w-6xl">
      <h1 className="text-xl font-bold text-slate-900">Limits &amp; Reports</h1>
      <p className="mt-1 text-sm text-slate-500">
        What we can handle right now. Last updated {LAST_UPDATED}
        {deployed ? ` · version ${deployed}` : ""}.
      </p>

      <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {HEADLINES.map((h) => (
          <div key={h.label} className={`rounded-xl border p-4 ${TONE_STYLE[h.tone]}`}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{h.label}</p>
              <Tag evidence={h.evidence} />
            </div>
            <p className="mt-2 text-xl font-bold text-slate-900">{h.value}</p>
            <p className="mt-2 text-sm text-slate-600">{h.detail}</p>
          </div>
        ))}
      </div>

      <details className="mt-10 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <summary className="cursor-pointer text-sm font-semibold text-slate-700">Full details for the team (tests, limits, problems, costs)</summary>
      <Section
        title="How many gifts a minute can each part handle?"
        intro="A gift only goes as fast as the slowest part. The part marked “Breaks first” is the one to fix first."
      >
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-100">
            <thead className="bg-slate-50">
              <tr><th className={th}>Part</th><th className={th}>Gifts a minute</th><th className={th}>Why</th><th className={th}>Status</th><th className={th}>Source</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {CAPACITY.map((c, i) => (
                <tr key={c.part} className={i === CAPACITY.length - 1 ? "bg-slate-50" : ""}>
                  <td className={`${td} font-medium text-slate-900`}>{c.part}</td>
                  <td className={`${td} whitespace-nowrap font-semibold text-slate-900`}>{c.perMinute}</td>
                  <td className={`${td} max-w-md`}>{c.limitedBy}</td>
                  <td className={td}><span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[c.status].className}`}>{STATUS_STYLE[c.status].label}</span></td>
                  <td className={td}><Tag evidence={c.evidence} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Sandbox and live" intro="Live is not queried by this page. These are the last things we confirmed.">
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-100">
            <thead className="bg-slate-50">
              <tr><th className={th}>Item</th><th className={th}>Sandbox</th><th className={th}>Live</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ENVIRONMENTS.map((e) => (
                <tr key={e.name}><td className={`${td} font-medium text-slate-900`}>{e.name}</td><td className={td}>{e.sandbox}</td><td className={td}>{e.live}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Open problems" intro="Most serious first.">
        <ul className="space-y-2">
          {OPEN_PROBLEMS.map((p) => (
            <li key={p.title} className="flex gap-3 rounded-xl border border-slate-200 bg-white p-4">
              <span className={`h-fit rounded px-2 py-0.5 text-xs font-semibold ${SEVERITY_STYLE[p.severity]}`}>{p.severity}</span>
              <div>
                <p className="text-sm font-semibold text-slate-900">{p.title}</p>
                <p className="mt-0.5 text-sm text-slate-600">{p.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Limits right now">
        <div className="space-y-6">
          {LIMIT_GROUPS.map((g) => (
            <div key={g.title}>
              <h3 className="text-sm font-semibold text-slate-800">{g.title}</h3>
              {g.intro && <p className="mt-0.5 text-xs text-slate-500">{g.intro}</p>}
              <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="min-w-full divide-y divide-slate-100">
                  <tbody className="divide-y divide-slate-100">
                    {g.rows.map((r) => (
                      <tr key={r.name}>
                        <td className={`${td} w-1/2`}>
                          {r.name}
                          {r.note && <span className="mt-0.5 block text-xs text-slate-500">{r.note}</span>}
                        </td>
                        <td className={`${td} font-semibold text-slate-900`}>{r.value}</td>
                        <td className={`${td} text-right`}><Tag evidence={r.evidence} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Test history" intro="All on a private copy with a stand-in Finix and email service, never on Vercel or the real Finix.">
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-100">
            <thead className="bg-slate-50">
              <tr><th className={th}>Date</th><th className={th}>Test</th><th className={th}>Result</th><th className={th}></th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {TEST_HISTORY.map((t) => (
                <tr key={t.what}>
                  <td className={`${td} whitespace-nowrap`}>{t.when}</td>
                  <td className={td}>{t.what}</td>
                  <td className={td}>{t.result}</td>
                  <td className={`${td} font-semibold ${t.pass ? "text-emerald-700" : "text-red-700"}`}>{t.pass ? "Passed" : "Failed"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="What it would cost to handle more" intro="Monthly, in US dollars.">
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-100">
            <thead className="bg-slate-50">
              <tr><th className={th}>Item</th><th className={th}>2,000 gifts a minute</th><th className={th}>10,000 gifts a minute</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {COST_TABLE.map((c, i) => (
                <tr key={c.item} className={i === COST_TABLE.length - 1 ? "bg-slate-50 font-semibold" : ""}>
                  <td className={td}>{c.item}</td><td className={td}>{c.at2000}</td><td className={td}>{c.at10000}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-slate-500"><Tag evidence="ESTIMATE" /> {COST_NOTES}</p>
      </Section>

      <Section title="Key: where each number comes from">
        <ul className="space-y-1.5">
          {EVIDENCE_MEANING.map((e) => (
            <li key={e.tag} className="flex items-start gap-3 text-sm text-slate-700">
              <span className="w-24 shrink-0"><Tag evidence={e.tag} /></span>
              <span>{e.meaning}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Full reports and how to keep this page current">
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
          {REPORT_FILES.map((f) => (<li key={f}>{f}</li>))}
        </ul>
        <p className="mt-3 text-sm text-slate-600">
          To update: edit <code className="rounded bg-slate-100 px-1">src/lib/platformStatus/data.ts</code>, change the date at the top, and release it. Limits that
          exist in the code are read from the code, so those numbers always match what the site really enforces.
        </p>
      </Section>
      </details>
    </div>
  );
}
