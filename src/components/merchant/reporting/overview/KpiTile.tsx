import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import InfoTip from "./InfoTip";

export default function KpiTile({
  label,
  value,
  icon,
  tip,
  hint,
  delta,
  spark,
  size = "md",
  className = "",
  href,
  actionLabel = "open report",
}: {
  label: string;
  value: string;
  icon: ReactNode;
  /** Plain-language definition shown behind a small "i". */
  tip?: string;
  hint?: ReactNode;
  delta?: ReactNode;
  spark?: ReactNode;
  size?: "md" | "lg";
  className?: string;
  /** When set, the whole tile opens this page. */
  href?: string;
  actionLabel?: string;
}) {
  const hero = size === "lg";
  const body = (
    <>
      {/* In a narrow tile the label drops under the icon rather than spilling out of the card. */}
      <div className={`relative flex flex-wrap items-center gap-2 ${href ? "pr-6" : ""}`}>
        <span
          className={`inline-flex shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 ${hero ? "h-9 w-9" : "h-8 w-8"}`}
          aria-hidden
        >
          {icon}
        </span>
        <span className="flex-1 basis-20 text-xs font-semibold text-slate-500">
          {label}
          {tip && <InfoTip text={tip} label={label} />}
        </span>
        {href && (
          <ArrowUpRight
            className="absolute right-0 top-2 h-4 w-4 text-slate-400 transition group-hover:text-indigo-600 motion-reduce:transition-none"
            aria-hidden
          />
        )}
      </div>
      {/* The figure stays on one line: it shrinks to the tile's width instead of breaking mid-number. */}
      <div className="mt-3 [container-type:inline-size]">
        <div
          className="whitespace-nowrap font-bold leading-tight tracking-tight text-slate-900 tabular-nums"
          style={{ fontSize: `min(${hero ? "3rem" : "1.5rem"}, ${Math.floor(165 / Math.max(value.length, 1))}cqi)` }}
        >
          {value}
        </div>
      </div>
      <div className="mt-1.5 flex min-h-[1.25rem] flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
        {delta}
        {hint && <span>{hint}</span>}
      </div>
      {spark && (
        <div className={`mt-auto pt-3 ${hero ? "max-w-md" : ""}`}>{spark}</div>
      )}
    </>
  );
  const base = `group relative flex flex-col rounded-2xl border border-slate-200/70 bg-white p-4 shadow-sm transition duration-200 hover:border-slate-300 hover:shadow-md motion-reduce:transition-none ${hero ? "sm:p-6" : ""} ${className}`;
  if (href) {
    return (
      <Link
        href={href}
        aria-label={`${label}: ${actionLabel}`}
        className={`${base} outline-none hover:border-indigo-200 focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2`}
      >
        {body}
      </Link>
    );
  }
  return <div className={base}>{body}</div>;
}
