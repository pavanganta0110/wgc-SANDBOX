"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";

const SHOWN = 200;

/** The report's rows on screen before downloading. The data goes from our server to the browser; the AI never sees it. */
export default function AskReportPreview({ title, rows, onClose }: { title: string; rows: string[][]; onClose: () => void }) {
  useEffect(() => {
    const escape = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose]);

  const [header = [], ...body] = rows;

  // In the body, so the side panel can't clip it.
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="flex max-h-full w-full max-w-5xl flex-col rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3">
          <p className="text-sm font-semibold text-slate-900">{title}</p>
          <button type="button" onClick={onClose} autoFocus className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700">
            Close
          </button>
        </div>
        {body.length === 0 ? (
          <p className="p-5 text-sm text-slate-600">This report has no rows.</p>
        ) : (
          <div className="min-h-0 overflow-auto">
            {/* On a phone each row is a small card, so no column is off screen. */}
            <ul className="divide-y divide-slate-200 sm:hidden">
              {body.slice(0, SHOWN).map((row, r) => (
                <li key={r} className="px-5 py-3 text-sm">
                  <p className="font-semibold text-slate-900">{row[0]}</p>
                  <dl className="mt-1 space-y-0.5">
                    {row.slice(1).map((cell, c) =>
                      cell === "" ? null : (
                        <div key={c} className="flex justify-between gap-4">
                          <dt className="shrink-0 text-slate-500">{header[c + 1]}</dt>
                          <dd className="min-w-0 break-words text-right text-slate-800">{cell}</dd>
                        </div>
                      ),
                    )}
                  </dl>
                </li>
              ))}
            </ul>
            <table className="hidden w-full text-left text-sm sm:table">
              <thead className="sticky top-0 bg-slate-100 text-slate-700">
                <tr>
                  {header.map((h, i) => (
                    <th key={i} className="whitespace-nowrap px-3 py-2 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {body.slice(0, SHOWN).map((row, r) => (
                  <tr key={r} className="border-b border-slate-100">
                    {row.map((cell, c) => (
                      <td key={c} className="whitespace-nowrap px-3 py-2 text-slate-800">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {body.length > SHOWN && (
          <p className="border-t border-slate-200 px-5 py-2 text-xs text-slate-500">
            Showing the first {SHOWN} of {body.length} rows. Download the file to see all of them.
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}
