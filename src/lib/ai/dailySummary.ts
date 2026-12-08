/**
 * What needs attention, shown when the assistant opens. Worked out from our own records with the same lookups,
 * permissions and row scope as the chat. No AI call: nothing is sent to the provider and it costs nothing.
 * A card the user isn't allowed to see is simply left out.
 */
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { queryDonorReport } from "@/lib/reporting/donorReport";
import { DEFAULT_SOURCE_TOGGLES, MAX_AGGREGATED_DONORS } from "@/lib/reporting/types";
import { ToolInputError } from "./actionTools";
import { runRecordTool } from "./recordTools";
import { screensFor } from "./screens";

export interface SummaryCard {
  id: "received" | "failed" | "recurring" | "donors" | "deposit";
  label: string;
  value: string;
  detail: string;
  tone: "plain" | "good" | "attention";
  href: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export async function dailySummary(auth: MerchantAuthContext, embeddedMenu: string[] | null = null, now = new Date()): Promise<SummaryCard[]> {
  const record = <T>(name: string, input: object) => runRecordTool(auth, name, input, embeddedMenu) as Promise<T>;
  type Payments = { count: number; totalAmount: string };

  const cards: (() => Promise<SummaryCard | null>)[] = [
    async () => {
      const r = await record<Payments>("list_payments", { period: "last_7_days", status: "succeeded" });
      return { id: "received", label: "Received, last 7 days", value: r.totalAmount, detail: plural(r.count, "payment"), tone: "plain", href: "/merchant/transactions/payments" };
    },
    async () => {
      const r = await record<{ needingAttention: number }>("list_recurring", { status: "failing" });
      const n = r.needingAttention;
      return { id: "recurring", label: "Recurring gifts", value: n ? `${n} need${n === 1 ? "s" : ""} attention` : "All healthy", detail: n ? "Review before the money is lost" : "Nothing to fix", tone: n ? "attention" : "good", href: "/merchant/recurring-donors" };
    },
    async () => {
      const r = await record<Payments>("list_payments", { period: "last_7_days", status: "failed" });
      return { id: "failed", label: "Failed payments, last 7 days", value: String(r.count), detail: r.count ? `${r.totalAmount} did not go through` : "Nothing failed", tone: r.count ? "attention" : "good", href: "/merchant/transactions/payments" };
    },
    async () => {
      if (!screensFor(auth, embeddedMenu).some((s) => s.href === "/merchant/donors")) return null;
      const report = await queryDonorReport(auth, {
        reportType: "DONORS",
        dateRange: { key: "all" },
        sources: DEFAULT_SOURCE_TOGGLES,
        amountCalculation: "NET",
        columns: ["donorName"],
        filters: {},
        sortBy: "DATE",
        sortDirection: "desc",
        page: 1,
        pageSize: MAX_AGGREGATED_DONORS,
      });
      const since = now.getTime() - 7 * 24 * 60 * 60 * 1000;
      const n = report.rows.filter((r) => r.firstDonationDate && r.firstDonationDate.getTime() >= since).length;
      return { id: "donors", label: "First-time donors, last 7 days", value: String(n), detail: n ? "Say thank you while it's fresh" : "None this week", tone: n ? "good" : "plain", href: "/merchant/donors" };
    },
    async () => {
      const r = await record<{ deposits: { amount: string; status: string | null; arrived: string | null; expectedArrival: string | null; created: string | null }[] }>("list_deposits", {});
      const d = r.deposits[0];
      if (!d) return null;
      const failed = d.status?.toUpperCase() === "FAILED";
      const when = d.arrived ? `Arrived ${shortDay(d.arrived)}` : d.expectedArrival ? `Expected ${shortDay(d.expectedArrival)}` : d.created ? `Sent ${shortDay(d.created)}` : "";
      return { id: "deposit", label: "Latest bank deposit", value: d.amount, detail: failed ? "This deposit failed" : when, tone: failed ? "attention" : "plain", href: "/merchant/deposits" };
    },
  ];

  const settled = await Promise.all(
    cards.map((card) =>
      card().catch((err) => {
        // "Not allowed" is expected for some roles; anything else is worth seeing in the logs.
        if (!(err instanceof ToolInputError)) console.error("ask summary card failed:", err);
        return null;
      }),
    ),
  );
  return settled.filter((c): c is SummaryCard => c !== null);
}
