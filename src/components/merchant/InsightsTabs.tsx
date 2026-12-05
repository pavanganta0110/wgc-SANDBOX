"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { usePaymentWording } from "@/components/merchant/PaymentModeContext";

const TABS = [
  { key: "payments", label: "Payments" },
  { key: "authorizations", label: "Authorizations" },
  { key: "refunds", label: "Refunds" },
  { key: "disputes", label: "Disputes" },
  { key: "bank-returns", label: "Bank Returns" },
  { key: "deposits", label: "Deposits" },
  { key: "external", label: "External Donations" },
];

export default function InsightsTabs() {
  const pw = usePaymentWording();
  const router = useRouter();
  const searchParams = useSearchParams();
  const currentTab = searchParams.get("tab") || "payments";

  const handleClick = (key: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", key);
    router.push(`?${params.toString()}`);
  };

  return (
    <div className="flex items-center gap-6 overflow-x-auto border-b border-slate-200">
      {TABS.map((tab) => (
        <button
          key={tab.key}
          onClick={() => handleClick(tab.key)}
          className={`whitespace-nowrap pb-3 text-sm font-semibold border-b-2 -mb-px transition-colors ${
            currentTab === tab.key
              ? "text-indigo-600 border-indigo-600"
              : "text-slate-500 border-transparent hover:text-slate-700"
          }`}
        >
          {pw(tab.label)}
        </button>
      ))}
    </div>
  );
}
