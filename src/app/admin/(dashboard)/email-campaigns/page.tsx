import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getAdminSession } from "@/lib/auth/session";
import NewCampaignButton from "@/components/announcements/NewCampaignButton";

export const dynamic = "force-dynamic";

const when = (d: Date | null) => (d ? d.toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric" }) : "—");
const badge: Record<string, string> = { DRAFT: "bg-slate-100 text-slate-700", ACTIVE: "bg-emerald-100 text-emerald-800", PAUSED: "bg-amber-100 text-amber-800", DONE: "bg-blue-100 text-blue-800" };

/** Series of emails sent over days, each only to the people it still applies to. */
export default async function EmailCampaignsPage() {
  if (!(await getAdminSession())) redirect("/admin/login");
  const rows = await prisma.emailSequence.findMany({ orderBy: { createdAt: "desc" }, take: 100, include: { _count: { select: { steps: true, enrollments: true } } } });
  return (
    <div className="max-w-5xl mx-auto">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 mb-1">Email campaigns</h1>
          <p className="text-sm text-slate-500">A series of emails sent over days: for example a first email, then a reminder a few days later that stops for anyone who already acted. Times are Central.</p>
        </div>
        <NewCampaignButton />
      </div>
      {rows.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-100 p-8 text-center text-sm text-slate-500">No campaigns yet.</div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-wider text-slate-500">
              <tr><th className="px-4 py-3">Campaign</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Emails</th><th className="px-4 py-3">People</th><th className="px-4 py-3">Started</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="px-4 py-3"><Link href={`/admin/email-campaigns/${r.id}`} className="font-semibold text-blue-700 hover:underline">{r.name}</Link></td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${badge[r.status] ?? badge.DRAFT}`}>{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</span></td>
                  <td className="px-4 py-3 text-slate-600">{r._count.steps}</td>
                  <td className="px-4 py-3 text-slate-600">{r._count.enrollments || "—"}</td>
                  <td className="px-4 py-3 text-slate-500">{when(r.startedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
