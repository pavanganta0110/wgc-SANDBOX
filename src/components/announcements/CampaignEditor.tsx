"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";

type Step = { delayDays: number; subject: string; bodyText: string };
type Person = { email: string; name: string | null; organizationName: string };

export default function CampaignEditor({
  id,
  initial,
  audiences,
  stopRules,
  adminEmail,
  canStart,
}: {
  id: string;
  initial: { name: string; audience: string; stopWhen: string; steps: Step[] };
  audiences: { value: string; label: string }[];
  stopRules: { value: string; label: string }[];
  adminEmail: string;
  canStart: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState(initial.name === "Untitled campaign" ? "" : initial.name);
  const [audience, setAudience] = useState(initial.audience);
  const [stopWhen, setStopWhen] = useState(initial.stopWhen);
  const [steps, setSteps] = useState<Step[]>(initial.steps.length ? initial.steps : [{ delayDays: 0, subject: "", bodyText: "" }]);
  const [briefs, setBriefs] = useState<Record<number, string>>({});
  const [people, setPeople] = useState<{ count: number; people: Person[] } | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "test" | "start" | number>("");
  const [reviewed, setReviewed] = useState(false);

  const patch = (body: unknown) =>
    fetch(`/api/admin/sequences/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);

  const save = async (quiet = false) => {
    setBusy("save");
    const res = await patch({ name, audience, stopWhen, steps });
    setBusy("");
    if (!res?.ok) {
      toast.error((await res?.json().catch(() => ({})))?.error || "Could not save.");
      return false;
    }
    if (!quiet) toast.success("Saved.");
    return true;
  };

  useEffect(() => {
    setReviewed(false);
    patch({ audience })
      .then(() => fetch(`/api/admin/sequences/${id}/audience`))
      .then((r) => (r.ok ? r.json() : null))
      .then(setPeople)
      .catch(() => setPeople(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audience]);

  const setStep = (i: number, change: Partial<Step>) => setSteps((all) => all.map((s, n) => (n === i ? { ...s, ...change } : s)));

  const draftWithAi = async (i: number) => {
    const s = steps[i];
    if (s.bodyText.trim() && !window.confirm("The AI will rewrite this email. Continue?")) return;
    setBusy(i);
    const res = await fetch(`/api/admin/sequences/${id}/ai-draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ brief: briefs[i] ?? "", subject: s.subject, bodyText: s.bodyText }),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    setBusy("");
    if (!res?.ok) return toast.error(body?.error || "The AI could not write that.");
    setStep(i, { subject: body.subject, bodyText: body.bodyText });
    setBriefs((b) => ({ ...b, [i]: "" }));
    toast.success("Drafted. Read it and edit before starting.");
  };

  const test = async () => {
    if (!(await save(true))) return;
    setBusy("test");
    const res = await fetch(`/api/admin/sequences/${id}/test`, { method: "POST" }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    setBusy("");
    if (res?.ok) toast.success(`All ${steps.length} test emails sent to ${adminEmail}.`);
    else toast.error(body?.error || "The test could not be sent.");
  };

  const start = async () => {
    if (!people || !(await save(true))) return;
    if (!window.confirm(`Start "${name || "this campaign"}" for ${people.count} ${people.count === 1 ? "person" : "people"}? The first email goes out now and the rest on their days. This cannot be undone, but you can pause it.`)) return;
    setBusy("start");
    const res = await fetch(`/api/admin/sequences/${id}/start`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedCount: people.count }) }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    if (!res?.ok) {
      toast.error(body?.error || "Could not start.");
      setBusy("");
      return;
    }
    // Send the first email (day 0) right away; later ones go out on their days.
    for (let i = 0; i < 2000; i++) {
      const r = await fetch(`/api/admin/sequences/${id}/run`, { method: "POST" }).catch(() => null);
      const b = await r?.json().catch(() => ({}));
      if (!r?.ok || !b?.more) break;
    }
    router.refresh();
  };

  const ready = name.trim() && steps.length > 0 && steps.every((s) => s.subject.trim() && s.bodyText.trim());
  return (
    <div className="mt-4 space-y-6">
      <h1 className="text-2xl font-bold text-slate-900">Campaign</h1>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="block sm:col-span-3">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Name (only you see this)</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" placeholder="Ask WGC launch" />
        </label>
        <label className="block sm:col-span-2">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Send to</span>
          <select value={audience} onChange={(e) => setAudience(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm">
            {audiences.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Stop rule</span>
          <select value={stopWhen} onChange={(e) => setStopWhen(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm">
            {stopRules.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </select>
        </label>
      </div>

      <div className="space-y-4">
        {steps.map((s, i) => (
          <div key={i} className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-slate-900">Email {i + 1}</h2>
              <div className="flex items-center gap-3 text-sm text-slate-600">
                <label className="flex items-center gap-2">
                  Send on day
                  <input type="number" min={0} max={90} value={s.delayDays} onChange={(e) => setStep(i, { delayDays: Number(e.target.value) })} className="w-20 rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
                </label>
                <span className="text-xs text-slate-400">{s.delayDays === 0 ? "right after you start" : `${s.delayDays} days after`}</span>
                {steps.length > 1 && <button type="button" onClick={() => setSteps((all) => all.filter((_, n) => n !== i))} className="text-xs font-semibold text-red-600 hover:underline">Remove</button>}
              </div>
            </div>
            <div className="mt-3 rounded-xl border border-blue-100 bg-blue-50/50 p-3">
              <textarea value={briefs[i] ?? ""} onChange={(e) => setBriefs((b) => ({ ...b, [i]: e.target.value }))} rows={2} maxLength={3000} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" placeholder={s.bodyText.trim() ? "What should change?" : "Write with AI: what is this email about? Only the facts you give are used."} />
              <div className="mt-2 text-right">
                <button type="button" onClick={() => draftWithAi(i)} disabled={busy !== "" || !(briefs[i] ?? "").trim()} className="rounded-lg bg-blue-700 px-3.5 py-1.5 text-sm font-bold text-white disabled:opacity-50">{busy === i ? "Writing…" : s.bodyText.trim() ? "Revise" : "Draft it"}</button>
              </div>
            </div>
            <input value={s.subject} onChange={(e) => setStep(i, { subject: e.target.value })} maxLength={150} className="mt-3 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" placeholder="Subject" />
            <textarea value={s.bodyText} onChange={(e) => setStep(i, { bodyText: e.target.value })} rows={9} maxLength={8000} className="mt-3 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm leading-relaxed" placeholder={"Hi {{firstName}},\n\nPlain text. A blank line starts a new paragraph."} />
          </div>
        ))}
        {steps.length < 8 && (
          <button type="button" onClick={() => setSteps((all) => [...all, { delayDays: (all[all.length - 1]?.delayDays ?? 0) + 3, subject: "", bodyText: "" }])} className="rounded-xl border border-dashed border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">+ Add another email</button>
        )}
        <p className="text-xs text-slate-500">{"{{firstName}} and {{organizationName}} are filled in for each person. An unsubscribe link is added to every email. Anyone who unsubscribes gets no more."}</p>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-bold text-slate-900">Who is enrolled{people ? `: ${people.count}` : ""}</h2>
        {people === null ? <p className="mt-2 text-sm text-slate-500">Loading…</p> : people.count === 0 ? <p className="mt-2 text-sm text-slate-500">No one is in this audience.</p> : (
          <ul className="mt-2 max-h-48 space-y-1 overflow-auto text-sm text-slate-600">
            {people.people.map((p) => <li key={p.email}>{p.name ? `${p.name} · ` : ""}{p.email} <span className="text-slate-400">({p.organizationName})</span></li>)}
          </ul>
        )}
        <p className="mt-2 text-xs text-slate-500">The list is fixed when you start. Disabled users and anyone who unsubscribed are left out.</p>
      </div>

      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={() => save()} disabled={busy !== ""} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">{busy === "save" ? "Saving…" : "Save draft"}</button>
        <button type="button" onClick={test} disabled={busy !== "" || !ready} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">{busy === "test" ? "Sending…" : `Send all ${steps.length} as tests to ${adminEmail}`}</button>
      </div>

      {canStart ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <label className="flex items-start gap-2.5 text-sm text-amber-900">
            <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} className="mt-1" />
            <span>I read every email, sent myself the tests, and checked who is enrolled.</span>
          </label>
          <button type="button" onClick={start} disabled={!reviewed || !ready || !people || people.count === 0 || busy !== ""} className="mt-4 rounded-xl bg-wgc-gold-500 px-5 py-2.5 text-sm font-bold text-wgc-navy-950 hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50">
            {busy === "start" ? "Starting…" : `Start for ${people?.count ?? 0}`}
          </button>
        </div>
      ) : (
        <p className="text-sm text-slate-500">Only a WGC super admin can start a campaign. You can write the emails and send yourself tests.</p>
      )}
    </div>
  );
}
