"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ChatAction } from "@/lib/ai/actionTools";

/** Read by GivingCampaignComposer. */
const CAMPAIGN_DRAFT_KEY = "wgc_ai_campaign_draft";

export default function AskActionCard({ action, onDone }: { action: ChatAction; onDone: (message: string) => void }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "saving" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (action.kind !== "create" || state !== "idle") return;
    setState("saving");
    setError(null);
    try {
      const res = await fetch(action.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action.body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't save. Try again.");
      setState("done");
      onDone(`Done: ${action.title.toLowerCase()} saved.`);
    } catch (err) {
      setState("idle");
      setError(err instanceof Error ? err.message : "Couldn't save. Try again.");
    }
  }

  function open() {
    if (action.kind !== "open") return;
    if (action.draft) sessionStorage.setItem(CAMPAIGN_DRAFT_KEY, JSON.stringify(action.draft));
    router.push(action.href);
  }

  const buttonClass = "rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";

  return (
    <div className="w-full max-w-[85%] self-start rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4">
      <p className="text-sm font-semibold text-slate-900">{action.title}</p>
      {action.details.length > 0 && (
        <dl className="mt-2 space-y-1 text-sm">
          {action.details.map(([k, v]) => (
            <div key={k} className="flex gap-2">
              <dt className="w-32 shrink-0 text-slate-500">{k}</dt>
              <dd className="min-w-0 whitespace-pre-wrap break-words text-slate-800">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="mt-3 flex items-center gap-3">
        {action.kind === "open" ? (
          <button type="button" onClick={open} className={buttonClass}>
            {action.button}
          </button>
        ) : state === "done" ? (
          <Link href={action.doneHref} className="text-sm font-semibold text-indigo-700 underline">
            Saved. View it
          </Link>
        ) : (
          <button type="button" onClick={confirm} disabled={state === "saving"} className={buttonClass}>
            {state === "saving" ? "Saving..." : action.button}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-rose-600">
          {error}
        </p>
      )}
    </div>
  );
}
