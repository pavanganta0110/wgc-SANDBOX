import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getAdminSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const STEP_NAMES = ["Organization", "Processing", "Control person", "Owners", "Bank", "Terms"];

const when = (date: Date) => date.toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** People who started the Get Started form and have not submitted it. */
export default async function UnfinishedApplicationsPage() {
  if (!(await getAdminSession())) redirect("/admin/login");

  const drafts = await prisma.onboardingDraft.findMany({
    where: { completedAt: null },
    orderBy: { lastActivityAt: "desc" },
    take: 500,
    select: { id: true, email: true, organizationName: true, contactName: true, contactPhone: true, step: true, createdAt: true, lastActivityAt: true, reminderSentAt: true },
  });
  // One row per person: their most recent attempt.
  const latest = [...new Map([...drafts].reverse().map((d) => [d.email, d])).values()].reverse();

  return (
    <div className="max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold text-slate-900 mb-1">Unfinished Applications</h1>
      <p className="text-sm text-slate-500 mb-6">
        People who started the application and haven&apos;t submitted it. Each gets one email with a link to finish. Times are Central.
      </p>
      {latest.length === 0 ? (
        <p className="bg-white border border-slate-100 rounded-2xl p-8 text-center text-sm text-slate-500">No unfinished applications.</p>
      ) : (
        <div className="bg-white border border-slate-100 rounded-2xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-slate-500 border-b border-slate-100">
                {["Organization", "Contact", "Got to", "Started", "Last activity", "Reminder emailed"].map((h) => (
                  <th key={h} className="px-4 py-3 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {latest.map((d) => (
                <tr key={d.id} className="border-b border-slate-50 align-top">
                  <td className="px-4 py-3 font-medium text-slate-900">{d.organizationName || "—"}</td>
                  <td className="px-4 py-3 text-slate-700">
                    {d.contactName && <div>{d.contactName}</div>}
                    <a href={`mailto:${d.email}`} className="text-[#0B5DBC]">{d.email}</a>
                    {d.contactPhone && <div className="text-slate-500">{d.contactPhone}</div>}
                  </td>
                  <td className="px-4 py-3 text-slate-700">Step {d.step} of 6 · {STEP_NAMES[d.step - 1]}</td>
                  <td className="px-4 py-3 text-slate-500">{when(d.createdAt)}</td>
                  <td className="px-4 py-3 text-slate-500">{when(d.lastActivityAt)}</td>
                  <td className="px-4 py-3 text-slate-500">{d.reminderSentAt ? when(d.reminderSentAt) : "Not yet"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
