"use client";

import { useState } from "react";

export default function AnnouncementUnsubscribeButton({ token }: { token: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const submit = async () => {
    setState("busy");
    const res = await fetch(`/api/announcements/unsubscribe/${encodeURIComponent(token)}`, { method: "POST" }).catch(() => null);
    setState(res?.ok ? "done" : "error");
  };
  if (state === "done") {
    return (
      <>
        <h1 className="text-lg font-bold text-slate-900 mb-2">You&apos;re unsubscribed</h1>
        <p className="text-sm text-slate-500">You won&apos;t get product emails from WGC Payments any more. Account and billing emails will still reach you.</p>
      </>
    );
  }
  return (
    <>
      <h1 className="text-lg font-bold text-slate-900 mb-2">Unsubscribe from WGC product emails?</h1>
      <p className="text-sm text-slate-500 mb-6">You&apos;ll stop getting news and feature announcements. Account and billing emails will still reach you.</p>
      <button type="button" onClick={submit} disabled={state === "busy"} className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">
        {state === "busy" ? "Unsubscribing…" : "Unsubscribe"}
      </button>
      {state === "error" && <p className="mt-4 text-sm text-red-600">Something went wrong. Please try again.</p>}
    </>
  );
}
