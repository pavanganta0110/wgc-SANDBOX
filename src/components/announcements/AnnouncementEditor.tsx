"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { textToHtml, unsubscribeFooter } from "@/lib/announcements/render";

type Person = { email: string; name: string | null; organizationName: string };

export default function AnnouncementEditor({
  id,
  initial,
  audiences,
  adminEmail,
  canSend,
}: {
  id: string;
  initial: { subject: string; bodyText: string; audience: string };
  audiences: { value: string; label: string }[];
  adminEmail: string;
  canSend: boolean;
}) {
  const router = useRouter();
  const [subject, setSubject] = useState(initial.subject === "Untitled announcement" ? "" : initial.subject);
  const [bodyText, setBodyText] = useState(initial.bodyText);
  const [audience, setAudience] = useState(initial.audience);
  const [people, setPeople] = useState<{ count: number; people: Person[] } | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "test" | "send">("");
  const [reviewed, setReviewed] = useState(false);
  const [brief, setBrief] = useState("");
  const [aiBusy, setAiBusy] = useState(false);

  const previewHtml = useMemo(
    () => textToHtml(bodyText || "Your message will show here.", { firstName: "Alex", organizationName: "Grace Community" }) + unsubscribeFooter("#"),
    [bodyText]
  );

  const save = async (quiet = false) => {
    setBusy("save");
    const res = await fetch(`/api/admin/announcements/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subject, bodyText, audience }) }).catch(() => null);
    setBusy("");
    if (!res?.ok) {
      toast.error((await res?.json().catch(() => ({})))?.error || "Could not save.");
      return false;
    }
    if (!quiet) toast.success("Saved.");
    return true;
  };

  const loadPeople = async () => {
    const res = await fetch(`/api/admin/announcements/${id}/audience`).catch(() => null);
    setPeople(res?.ok ? await res.json() : null);
  };
  useEffect(() => {
    setReviewed(false);
    // Save the audience choice first so the count matches what will be sent.
    fetch(`/api/admin/announcements/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ audience }) })
      .catch(() => null)
      .then(loadPeople);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audience]);

  const draftWithAi = async () => {
    if (bodyText.trim() && !window.confirm("The AI will rewrite what is in the message box now. Continue?")) return;
    setAiBusy(true);
    const res = await fetch(`/api/admin/announcements/${id}/ai-draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ brief, subject, bodyText }),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    setAiBusy(false);
    if (!res?.ok) return toast.error(body?.error || "The AI could not write that.");
    setSubject(body.subject);
    setBodyText(body.bodyText);
    setBrief("");
    toast.success("Drafted. Read it and edit before sending.");
  };

  const test = async () => {
    if (!(await save(true))) return;
    setBusy("test");
    const res = await fetch(`/api/admin/announcements/${id}/test`, { method: "POST" }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    setBusy("");
    if (res?.ok) toast.success(`Test sent to ${adminEmail}.`);
    else toast.error(body?.error || "The test could not be sent.");
  };

  const send = async () => {
    if (!people || !(await save(true))) return;
    if (!window.confirm(`Send "${subject}" to ${people.count} ${people.count === 1 ? "person" : "people"} now? This cannot be undone.`)) return;
    setBusy("send");
    let start = true;
    try {
      for (let i = 0; i < 2000; i++) {
        const res = await fetch(`/api/admin/announcements/${id}/send`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(start ? { start: true, expectedCount: people.count } : {}),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Sending stopped.");
        start = false;
        if (body.done) break;
      }
      toast.success("Sent.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sending stopped. Open the announcement to see where it got to.");
    }
    router.refresh();
  };

  const ready = subject.trim().length > 0 && bodyText.trim().length > 0;
  return (
    <div className="mt-4 grid gap-6 lg:grid-cols-2">
      <div className="space-y-5">
        <h1 className="text-2xl font-bold text-slate-900">Announcement</h1>
        <div className="rounded-2xl border border-blue-100 bg-blue-50/50 p-4">
          <span className="text-xs font-bold uppercase tracking-wider text-blue-800">Write with AI</span>
          <textarea value={brief} onChange={(e) => setBrief(e.target.value)} rows={3} maxLength={3000} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm" placeholder={bodyText.trim() ? "What should change? e.g. make it shorter, add the price" : "What is the email about? e.g. Ask WGC is now available for $15/month; owners add it from Billing; ask questions about their giving in plain words"} />
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">It only uses what you write here. You review and edit everything before it can be sent.</span>
            <button type="button" onClick={draftWithAi} disabled={aiBusy || !brief.trim()} className="shrink-0 rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{aiBusy ? "Writing…" : bodyText.trim() ? "Revise" : "Draft it"}</button>
          </div>
        </div>
        <label className="block">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Subject</span>
          <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" placeholder="Meet Ask WGC: your dashboard, in plain words" />
        </label>
        <label className="block">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Message</span>
          <textarea value={bodyText} onChange={(e) => setBodyText(e.target.value)} rows={16} maxLength={8000} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm leading-relaxed" placeholder={"Hi {{firstName}},\n\nWrite in plain text. A blank line starts a new paragraph.\n\n- Lines that start with a dash become a list\n- https:// links are made clickable"} />
          <span className="mt-1 block text-xs text-slate-500">{"{{firstName}} and {{organizationName}} are filled in for each person. An unsubscribe link is added automatically."}</span>
        </label>
        <label className="block">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Send to</span>
          <select value={audience} onChange={(e) => setAudience(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm">
            {audiences.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={() => save()} disabled={busy !== ""} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">{busy === "save" ? "Saving…" : "Save draft"}</button>
          <button type="button" onClick={test} disabled={busy !== "" || !ready} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">{busy === "test" ? "Sending…" : `Send test to ${adminEmail}`}</button>
        </div>
      </div>

      <div className="space-y-5">
        <div>
          <h2 className="text-sm font-bold text-slate-900 mb-2">Preview</h2>
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm leading-relaxed text-slate-800">
            <p className="mb-4 text-xs font-bold uppercase tracking-wider text-slate-400">Subject: {subject || "—"}</p>
            <div dangerouslySetInnerHTML={{ __html: previewHtml }} />
          </div>
          <p className="mt-1 text-xs text-slate-500">Shown with a sample name. Send yourself a test to see the real email.</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-bold text-slate-900">Who gets it{people ? `: ${people.count}` : ""}</h2>
          {people === null ? (
            <p className="mt-2 text-sm text-slate-500">Loading…</p>
          ) : people.count === 0 ? (
            <p className="mt-2 text-sm text-slate-500">No one is in this audience.</p>
          ) : (
            <ul className="mt-2 max-h-48 space-y-1 overflow-auto text-sm text-slate-600">
              {people.people.map((p) => <li key={p.email}>{p.name ? `${p.name} · ` : ""}{p.email} <span className="text-slate-400">({p.organizationName})</span></li>)}
            </ul>
          )}
          <p className="mt-2 text-xs text-slate-500">Partner-billed organizations, disabled users and anyone who unsubscribed are left out.</p>
        </div>
        {canSend ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
            <label className="flex items-start gap-2.5 text-sm text-amber-900">
              <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} className="mt-1" />
              <span>I read the preview, sent myself a test, and checked who gets it.</span>
            </label>
            <button type="button" onClick={send} disabled={!reviewed || !ready || !people || people.count === 0 || busy !== ""} className="mt-4 rounded-xl bg-wgc-gold-500 px-5 py-2.5 text-sm font-bold text-wgc-navy-950 hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50">
              {busy === "send" ? "Sending…" : `Send to ${people?.count ?? 0}`}
            </button>
          </div>
        ) : (
          <p className="text-sm text-slate-500">Only a WGC super admin can send. You can write the draft and send yourself a test.</p>
        )}
      </div>
    </div>
  );
}
