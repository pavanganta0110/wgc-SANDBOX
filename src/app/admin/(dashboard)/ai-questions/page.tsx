import { notFound, redirect } from "next/navigation";
import { isAiChatEnabled } from "@/lib/ai/chat";
import { REPORT_ROW_LIMIT, assistantCatalog, loadOrgUsage, loadQuestionReport } from "@/lib/ai/questionReport";
import { monthlyLimitDollars } from "@/lib/ai/usageLimit";
import { getAdminSession } from "@/lib/auth/session";

function Table({ head, rows, empty }: { head: string[]; rows: (string | number)[][]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-slate-500">{empty}</p>;
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white px-4">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
            {head.map((h) => (
              <th key={h} className="py-2 pr-3 font-semibold">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-slate-100 last:border-0">
              {row.map((cell, j) => (
                <td key={j} className="py-2 pr-3 text-slate-700">{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function AiQuestionsPage() {
  if (!(await getAdminSession())) redirect("/admin/login");
  if (!isAiChatEnabled()) notFound();
  const report = await loadQuestionReport(30);
  const catalog = assistantCatalog();
  const orgs = await loadOrgUsage();
  const limit = monthlyLimitDollars();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-xl font-bold text-slate-900">AI Questions</h1>
        <p className="mt-1 text-sm text-slate-500">
          Last 30 days: {report.questions.toLocaleString("en-US")} questions from {report.organizations.toLocaleString("en-US")} organizations. Questions and answers
          themselves are not saved.
          {report.questions === REPORT_ROW_LIMIT && ` Only the latest ${REPORT_ROW_LIMIT.toLocaleString("en-US")} are counted.`}
        </p>
      </header>

      <section className="space-y-2">
        <h2 className="text-sm font-bold text-slate-900">Token use and estimated cost</h2>
        <Table
          head={["Answer style", "Questions", "Tokens sent", "Tokens written", "Cost", "Per question"]}
          rows={report.usage.map((u) => [
            u.model,
            u.questions.toLocaleString("en-US"),
            u.inputTokens.toLocaleString("en-US"),
            u.outputTokens.toLocaleString("en-US"),
            "$" + u.costDollars.toFixed(4),
            ((u.costDollars / u.questions) * 100).toFixed(2) + " cents",
          ])}
          empty="No questions with token counts yet."
        />
        <p className="text-xs text-slate-500">Estimate from list prices, for organizations&apos; questions only. The Anthropic Console shows the actual bill.</p>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-bold text-slate-900">This month by organization (limit ${limit.toFixed(2)} each)</h2>
        <Table
          head={["Organization", "Questions", "Cost", "Of limit"]}
          rows={orgs.map((o) => [o.name, o.questions.toLocaleString("en-US"), "$" + o.costDollars.toFixed(4), Math.floor((o.costDollars / limit) * 100) + "%"])}
          empty="No questions this month."
        />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-bold text-slate-900">Could not answer (write help for these)</h2>
        <Table head={["Area", "What was asked", "Times"]} rows={report.unanswered.map((u) => [u.area.replace(/_/g, " "), u.summary || "-", u.count])} empty="Nothing yet." />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-bold text-slate-900">Most asked</h2>
        <p className="text-sm text-slate-500">
          Marked by users: {report.ratings.up.toLocaleString("en-US")} thumbs up, {report.ratings.down.toLocaleString("en-US")} thumbs down.
        </p>
        <Table head={["Topic", "Times", "Thumbs down"]} rows={report.topics.map((t) => [t.topic, t.count, t.down])} empty="No questions yet." />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-bold text-slate-900">Lookups it has now ({catalog.lookups.length})</h2>
        <Table head={["Lookup", "What it answers"]} rows={catalog.lookups.map((l) => [l.name, l.answers])} empty="None." />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-bold text-slate-900">Help articles it has now ({catalog.articles.length})</h2>
        <Table head={["How to"]} rows={catalog.articles.map((a) => [a])} empty="None." />
      </section>
    </div>
  );
}
