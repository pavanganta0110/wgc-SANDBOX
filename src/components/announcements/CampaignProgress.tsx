"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";

type Step = { id: string; position: number; delayDays: number; subject: string };
type Send = { stepId: string; status: string; error: string | null };
type Enrollment = { email: string; organizationName: string | null; status: string; stopReason: string | null; enrolledAt: string; sends: Send[] };

/** A started campaign: who is where, how each email ended, and pause / resume / send-now controls. */
export default function CampaignProgress({ id, name, status, canManage, stopWhen }: { id: string; name: string; status: string; canManage: boolean; stopWhen: string }) {
  const router = useRouter();
  const [data, setData] = useState<{ steps: Step[]; enrollments: Enrollment[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/sequences/${id}/enrollments`).catch(() => null);
    if (res?.ok) setData(await res.json());
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (path: string, body?: unknown) => {
    setBusy(true);
    const res = await fetch(`/api/admin/sequences/${id}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }).catch(() => null);
    const out = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) toast.error(out?.error || "That did not work.");
    return out;
  };

  const sendDue = async () => {
    setBusy(true);
    for (let i = 0; i < 2000; i++) {
      const res = await fetch(`/api/admin/sequences/${id}/run`, { method: "POST" }).catch(() => null);
      const out = await res?.json().catch(() => ({}));
      if (!res?.ok) {
        toast.error(out?.error || "Sending stopped.");
        break;
      }
      if (!out.more) {
        toast.success(`Done. ${out.sent} sent now.`);
        break;
      }
    }
    setBusy(false);
    await load();
    router.refresh();
  };

  const counts = (data?.enrollments ?? []).reduce<Record<string, number>>((m, e) => ({ ...m, [e.status]: (m[e.status] ?? 0) + 1 }), {});
  const cell = (e: Enrollment, step: Step) => {
    const s = e.sends.find((x) => x.stepId === step.id);
    if (!s) return e.status === "ACTIVE" ? `due day ${step.delayDays}` : "—";
    return s.status.charAt(0) + s.status.slice(1).toLowerCase() + (s.error ? ` (${s.error})` : "");
  };

  return (
    <div className="mt-4">
      <h1 className="text-2xl font-bold text-slate-900">{name}</h1>
      <p className="mt-1 text-sm text-slate-500">
        {status === "ACTIVE" ? "Running." : status === "PAUSED" ? "Paused: nothing is sent until you resume." : "Finished."} {data?.enrollments.length ?? 0} people: {counts.ACTIVE ?? 0} in progress, {counts.COMPLETED ?? 0} finished, {counts.STOPPED ?? 0} stopped. Rule: {stopWhen}.
      </p>
      {canManage && (
        <div className="mt-4 flex flex-wrap gap-3">
          {status === "ACTIVE" && <button type="button" disabled={busy} onClick={async () => { await act("pause", { paused: true }); router.refresh(); }} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50">Pause</button>}
          {status === "PAUSED" && <button type="button" disabled={busy} onClick={async () => { await act("pause", { paused: false }); router.refresh(); }} className="rounded-xl bg-wgc-navy-950 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">Resume</button>}
          {status === "ACTIVE" && <button type="button" disabled={busy} onClick={sendDue} className="rounded-xl bg-wgc-navy-950 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{busy ? "Sending…" : "Send what is due now"}</button>}
        </div>
      )}
      <p className="mt-2 text-xs text-slate-500">Emails also go out by themselves every day at about 9:30 am Central.</p>
      <div className="mt-6 overflow-auto rounded-2xl border border-slate-100 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-4 py-3">Email</th><th className="px-4 py-3">Organization</th><th className="px-4 py-3">Status</th>
              {data?.steps.map((s) => <th key={s.id} className="px-4 py-3">#{s.position + 1} · day {s.delayDays}</th>)}
            </tr>
          </thead>
          <tbody>
            {data?.enrollments.map((e) => (
              <tr key={e.email} className="border-t border-slate-100">
                <td className="px-4 py-2.5">{e.email}</td>
                <td className="px-4 py-2.5 text-slate-600">{e.organizationName ?? "—"}</td>
                <td className="px-4 py-2.5 text-slate-600">{e.status.charAt(0) + e.status.slice(1).toLowerCase()}{e.stopReason ? ` — ${e.stopReason}` : ""}</td>
                {data.steps.map((s) => <td key={s.id} className="px-4 py-2.5 text-slate-600">{cell(e, s)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
