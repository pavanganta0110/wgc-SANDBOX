"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown } from "lucide-react";

const TREND_OPTIONS = [
  { value: "daily", label: "Daily Trend" },
  { value: "weekly", label: "Weekly Trend" },
  { value: "monthly", label: "Monthly Trend" },
];

export default function TrendFilter() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const current = searchParams.get("trend") || "weekly";

  const handleChange = (value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("trend", value);
    router.push(`?${params.toString()}`);
  };

  return (
    <div className="relative">
      <select
        aria-label="Trend interval"
        value={current}
        onChange={(e) => handleChange(e.target.value)}
        className="appearance-none rounded-xl border border-slate-200 bg-white py-2 pl-4 pr-10 text-sm font-semibold text-slate-700 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
      >
        {TREND_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
