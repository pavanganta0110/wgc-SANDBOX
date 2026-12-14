"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";

type Row = { email: string; organizationName: string | null; status: string; error: string | null };

/** A started announcement: how far it got, who got it, and a button to carry on if the page was closed mid-send. */
export default function AnnouncementProgress({ id, subject, status }: { id: string; subject: string; status: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/announcements/${id}/recipients`).catch(() => null);
    if (res?.ok) setRows((await res.json()).recipients);
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  const counts = rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {});

  const carryOn = async () => {
    setBusy(true);
    try {
      for (let i = 0; i < 2000; i++) {
        const res = await fetch(`/api/admin/announcements/${id}/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Sending stopped.");
        if (body.done) break;
      }
      toast.success("Done.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sending stopped.");
    }
    setBusy(false);
    await load();
    router.refresh();
  };

  return (
    <div className="mt-4">
      <h1 className="text-2xl font-bold text-slate-900">{subject}</h1>
      <p className="mt-1 text-sm text-slate-500">
        {status === "SENT" ? "Sent." : "Sending in progress."} {rows.length} recipients: {counts.SENT ?? 0} sent, {counts.PENDING ?? 0} waiting, {counts.FAILED ?? 0} failed, {counts.SKIPPED ?? 0} skipped (unsubscribed).
      </p>
      {status === "SENDING" && (
        <button type="button" onClick={carryOn} disabled={busy} className="mt-4 rounded-xl bg-wgc-navy-950 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
          {busy ? "Sending…" : "Carry on sending"}
        </button>
      )}
      <div className="mt-6 overflow-hidden rounded-2xl border border-slate-100 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-wider text-slate-500">
            <tr><th className="px-4 py-3">Email</th><th className="px-4 py-3">Organization</th><th className="px-4 py-3">Status</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.email} className="border-t border-slate-100">
                <td className="px-4 py-2.5">{r.email}</td>
                <td className="px-4 py-2.5 text-slate-600">{r.organizationName ?? "—"}</td>
                <td className="px-4 py-2.5 text-slate-600">{r.status.charAt(0) + r.status.slice(1).toLowerCase()}{r.error ? ` — ${r.error}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
