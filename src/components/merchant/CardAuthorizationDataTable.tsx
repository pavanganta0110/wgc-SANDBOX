"use client";

import { useState } from "react";
import { ArrowUpDown } from "lucide-react";

export interface AuthorizationRow {
  brand: string;
  received: number;
  authorized: number;
  voided: number;
  authorizedAmount: number;
  rate: string;
  rateValue: number;
}

type SortKey = "brand" | "received" | "authorized" | "voided" | "authorizedAmount" | "rateValue";

export default function CardAuthorizationDataTable({
  rows,
  dimensionLabel,
}: {
  rows: AuthorizationRow[];
  dimensionLabel: string;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("received");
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
    { key: "brand", label: dimensionLabel },
    { key: "received", label: "Received Count" },
    { key: "authorized", label: "Authorized Count" },
    { key: "voided", label: "Voided Count" },
    { key: "authorizedAmount", label: "Authorized Amount" },
    { key: "rateValue", label: "Authorization Rate" },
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
        </tr>
      </thead>
      <tbody>
        {sorted.map((row) => (
          <tr key={row.brand}>
            <td className="font-medium text-slate-900">{row.brand}</td>
            <td>{row.received}</td>
            <td>{row.authorized}</td>
            <td>{row.voided}</td>
            <td>{row.authorizedAmount}</td>
            <td>{row.rate}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
