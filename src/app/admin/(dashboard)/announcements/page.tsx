import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getAdminSession } from "@/lib/auth/session";
import NewAnnouncementButton from "@/components/announcements/NewAnnouncementButton";

export const dynamic = "force-dynamic";

const when = (d: Date | null) => (d ? d.toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
const badge: Record<string, string> = { DRAFT: "bg-slate-100 text-slate-700", SENDING: "bg-amber-100 text-amber-800", SENT: "bg-emerald-100 text-emerald-800" };

/** Emails WGC writes to organization owners: product news and new features. */
export default async function AnnouncementsPage() {
  if (!(await getAdminSession())) redirect("/admin/login");
  const rows = await prisma.announcement.findMany({ orderBy: { createdAt: "desc" }, take: 100, include: { _count: { select: { recipients: true } } } });
  const sentCounts = await prisma.announcementRecipient.groupBy({ by: ["announcementId"], where: { status: "SENT" }, _count: { _all: true } });
  const sent = new Map(sentCounts.map((s) => [s.announcementId, s._count._all]));

  return (
    <div className="max-w-5xl mx-auto">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 mb-1">Announcements</h1>
          <p className="text-sm text-slate-500">Product news to organization owners. Write it, send yourself a test, review who it goes to, then send. Times are Central.</p>
        </div>
        <NewAnnouncementButton />
      </div>
      {rows.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-100 p-8 text-center text-sm text-slate-500">No announcements yet.</div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-wider text-slate-500">
              <tr><th className="px-4 py-3">Subject</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Sent</th><th className="px-4 py-3">Created</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="px-4 py-3"><Link href={`/admin/announcements/${r.id}`} className="font-semibold text-blue-700 hover:underline">{r.subject}</Link></td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${badge[r.status] ?? badge.DRAFT}`}>{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</span></td>
                  <td className="px-4 py-3 text-slate-600">{r._count.recipients ? `${sent.get(r.id) ?? 0} of ${r._count.recipients}` : "—"}</td>
                  <td className="px-4 py-3 text-slate-500">{when(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
