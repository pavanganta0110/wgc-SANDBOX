import { Clock } from "lucide-react";
import { formatCents } from "@/lib/format";
import { UNCONFIRMED_PAYMENT_HEADING, unconfirmedPaymentMessage } from "@/lib/payments/transferOutcome";

/** Shown when the processor has not said whether the money moved. Deliberately offers no way to pay again. */
export default function UnconfirmedPaymentNotice({
  organizationName,
  headingColor,
  bodyTextColor,
  totalCents,
  transferId,
}: {
  organizationName: string;
  headingColor?: string;
  bodyTextColor?: string;
  totalCents?: number;
  transferId?: string | null;
}) {
  return (
    <div role="status" className="text-center space-y-4 py-4">
      <Clock className="w-12 h-12 mx-auto text-amber-500" aria-hidden="true" />
      <h2 className="text-lg font-bold text-slate-900" style={{ color: headingColor }}>
        {UNCONFIRMED_PAYMENT_HEADING}
      </h2>
      {typeof totalCents === "number" && (
        <p className="text-sm text-slate-600" style={{ color: bodyTextColor }}>
          Amount: <span className="font-semibold">{formatCents(totalCents)}</span>
        </p>
      )}
      <p className="text-sm text-slate-600" style={{ color: bodyTextColor }}>
        {unconfirmedPaymentMessage(organizationName)}
      </p>
      {transferId && <p className="text-xs text-slate-400 font-mono">{transferId}</p>}
    </div>
  );
}
