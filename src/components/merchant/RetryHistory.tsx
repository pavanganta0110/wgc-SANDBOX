import Link from "next/link";
import { formatCents } from "@/lib/format";
import { formatDateTimeCDT } from "@/lib/formatDateTimeCDT";
import type { RelatedPayment } from "@/lib/giving/paymentRetry";

/** Connects a failed payment and the retries made from its payment-failed email. Renders nothing when there are none. */
export default function RetryHistory({ retryOf, retries }: { retryOf: RelatedPayment | null; retries: RelatedPayment[] }) {
  if (!retryOf && retries.length === 0) return null;
  const line = (label: string, p: RelatedPayment) => (
    <div key={`${label}-${p.transferId}`} className="flex items-center justify-between gap-3 text-sm py-1">
      <span className="text-slate-500">
        {label}
        {p.createdAt ? ` · ${formatDateTimeCDT(p.createdAt)}` : ""}
      </span>
      <Link href={`/merchant/transactions/payments/${p.transferId}`} className="font-semibold text-blue-600 hover:underline shrink-0">
        {formatCents(p.amountCents ?? 0)} · {(p.state || "PENDING").toUpperCase()}
      </Link>
    </div>
  );
  return (
    <div className="mt-2 sm:col-span-2">
      {retryOf && line("Retry of a failed payment", retryOf)}
      {retries.map((p) => line("Retried from the email", p))}
    </div>
  );
}
