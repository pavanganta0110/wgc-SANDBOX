"use client";

import { useState } from "react";
import { ArrowUpDown } from "lucide-react";

export interface AchReturnRow {
  reason: string;
  volume: string;
  volumeCents: number;
  count: number;
  pctOfReturns: string;
}

type SortKey = "reason" | "volumeCents" | "count";

export default function AchReturnsTable({ rows }: { rows: AchReturnRow[] }) {
  const [sortKey, setSortKey] = useState<SortKey>("volumeCents");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  const sorted = [...rows].sort((a, b) => {
    const aVal = a[sortKey];
    const bVal = b[sortKey];
    const cmp = typeof aVal === "string" ? aVal.localeCompare(String(bVal)) : Number(aVal) - Number(bVal);
    return sortDir === "asc" ? cmp : -cmp;
  });

  const columns: { key: SortKey; label: string }[] = [
    { key: "reason", label: "Reason Code" },
    { key: "volumeCents", label: "ACH Return Volume" },
    { key: "count", label: "ACH Return Count" },
  ];

  if (rows.length === 0) {
    return <p className="px-6 py-10 text-center text-sm text-slate-400">No results returned</p>;
  }

  return (
    <table className="wgc-table">
      <thead>
        <tr>
          {columns.map((col) => (
            <th key={col.key}>
              <button
                onClick={() => handleSort(col.key)}
                className="flex items-center gap-1 hover:text-slate-700"
              >
                {col.label}
                <ArrowUpDown className="w-3 h-3" />
              </button>
            </th>
          ))}
          <th>% of Returns</th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((row) => (
          <tr key={row.reason}>
            <td className="font-medium text-slate-900">{row.reason}</td>
            <td>{row.volume}</td>
            <td>{row.count}</td>
            <td>{row.pctOfReturns}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
