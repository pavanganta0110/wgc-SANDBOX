"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Eye } from "lucide-react";
import { confirmAction, type StoredAction } from "@/lib/ai/chatStore";
import type { DownloadFormat } from "@/lib/ai/reportAction";
import { parseCsv } from "@/lib/ai/parseCsv";
import AskReportPreview from "./AskReportPreview";

/** Read by GivingCampaignComposer. */
const CAMPAIGN_DRAFT_KEY = "wgc_ai_campaign_draft";

const DOWNLOAD_LABELS: Record<DownloadFormat, string> = { zip: "Separate PDFs (ZIP)", pdf: "PDF", xlsx: "Excel", csv: "CSV" };

export default function AskActionCard({ action, turn, index, onNavigate }: { action: StoredAction; turn: number; index: number; onNavigate?: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setError(null);
    try {
      await confirmAction(turn, index);
      // Shows the new item if its list is the screen behind the chat.
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save. Try again.");
    }
  }

  const [downloading, setDownloading] = useState<DownloadFormat | null>(null);

  const [preview, setPreview] = useState<string[][] | null>(null);
  const [viewing, setViewing] = useState(false);

  /** The file's contents, asked for with this user's own session. */
  async function fetchReport(format: DownloadFormat) {
    if (action.kind !== "download") throw new Error("Nothing to download.");
    const res = await fetch(action.endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ format, ...action.body }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Couldn't make the report. Try again.");
    return res;
  }

  async function view() {
    setViewing(true);
    setError(null);
    try {
      setPreview(parseCsv(await (await fetchReport("csv")).text()));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't make the report. Try again.");
    } finally {
      setViewing(false);
    }
  }

  async function download(format: DownloadFormat) {
    if (action.kind !== "download" || downloading) return;
    setDownloading(format);
    setError(null);
    try {
      const res = await fetchReport(format);
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = res.headers.get("Content-Disposition")?.match(/filename="(.+)"/)?.[1] ?? `report.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't make the report. Try again.");
    } finally {
      setDownloading(null);
    }
  }

  function open() {
    if (action.kind !== "open") return;
    if (action.draft) sessionStorage.setItem(CAMPAIGN_DRAFT_KEY, JSON.stringify(action.draft));
    onNavigate?.();
    // A draft is read when the composer first loads, so reload it if the user is already there.
    if (action.draft && window.location.pathname === action.href) window.location.reload();
    else router.push(action.href);
  }

  const buttonClass = "rounded-xl bg-[color:var(--brand-primary,#4f46e5)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
  const outlineClass =
    "inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-[color:var(--brand-primary,#818cf8)] hover:text-slate-900 disabled:opacity-50";

  return (
    <div className="w-full rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-sm font-semibold text-slate-900">{action.title}</p>
      {action.details.length > 0 && (
        <dl className="mt-2 space-y-1 text-sm">
          {action.details.map(([k, v]) => (
            <div key={k} className="flex flex-wrap gap-x-2">
              <dt className="w-32 shrink-0 text-slate-500">{k}</dt>
              <dd className="min-w-0 flex-[1_1_14rem] whitespace-pre-wrap break-words text-slate-800">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {action.kind === "download" && (
          <button type="button" onClick={view} disabled={viewing} className={`${buttonClass} inline-flex items-center gap-1.5`}>
            <Eye aria-hidden="true" className="h-4 w-4" />
            {viewing ? "Opening..." : "View"}
          </button>
        )}
        {action.kind === "download" ? (
          (action.formats ?? (["xlsx", "csv"] as DownloadFormat[])).map((format) => (
            <button key={format} type="button" onClick={() => download(format)} disabled={Boolean(downloading)} title={`Download ${DOWNLOAD_LABELS[format]}`} className={outlineClass}>
              <Download aria-hidden="true" className="h-3.5 w-3.5" />
              {downloading === format ? "Preparing..." : DOWNLOAD_LABELS[format]}
            </button>
          ))
        ) : action.kind === "open" ? (
          <button type="button" onClick={open} className={buttonClass}>
            {action.button}
          </button>
        ) : action.status === "done" ? (
          <Link href={action.doneHref} className="text-sm font-semibold text-indigo-700 underline">
            Saved. View it
          </Link>
        ) : (
          <>
            <button type="button" onClick={confirm} disabled={action.status === "saving"} className={buttonClass}>
              {action.status === "saving" ? "Saving..." : action.button}
            </button>
            {action.status === "saving" && (
              <Link href={action.doneHref} className="text-sm text-indigo-700 underline">
                Check if it saved
              </Link>
            )}
          </>
        )}
      </div>
      {preview && <AskReportPreview title={action.title} rows={preview} onClose={() => setPreview(null)} />}
      {error && (
        <p role="alert" className="mt-2 text-sm text-rose-600">
          {error}
        </p>
      )}
    </div>
  );
}
