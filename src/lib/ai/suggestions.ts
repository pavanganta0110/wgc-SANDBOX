/**
 * "What to ask next", written by us for each kind of answer. No AI call, so no cost, and every line is something
 * the assistant can do. Chosen only from lookups that worked, so a suggestion stays inside what this user can see.
 */
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { hasPermission } from "@/lib/auth/permissions";

type Needs = "export" | "orgLevel";
type Suggestion = string | { ask: string; needs: Needs };
const report = (ask: string): Suggestion => ({ ask, needs: "export" });
/** Emails, funds and bank payouts are for owners and admins. */
const org = (ask: string): Suggestion => ({ ask, needs: "orgLevel" });

const NEXT: Record<string, Suggestion[]> = {
  giving_totals: ["How much came in last month?", "Which giving link has collected the most?", report("Download this year's donor report")],
  list_payments: ["Show failed payments this month", "Which giving link has collected the most?", report("Giving link report with donors for this month")],
  find_donor: ["Which giving link did they give through?", "Do they have a recurring gift?", org("Write them a thank-you email")],
  lapsed_donors: [org("Write an email to bring them back"), report("Download the lapsed donor report"), "How much came in this month?"],
  list_recurring: ["Which recurring gifts are failing?", report("Download the recurring giving report"), "How much came in this month?"],
  giving_link_results: [report("Giving link report with donors"), report("Giving link report for last month"), "Create a giving link"],
  list_deposits: ["Show recent settlements", org("Were there any bank returns?"), "How much came in this month?"],
  list_settlements: ["When was the last deposit?", "Were there any refunds?"],
  list_refunds: ["Are there any open disputes?", org("Were there any bank returns?")],
  list_disputes: ["Were there any refunds?", "Show failed payments this month"],
  list_bank_returns: ["Show failed payments this month", "Which recurring gifts are failing?"],
  fund_totals: ["How much came in this month?", org("Create a fund")],
  list_funds: ["How much has each fund received this year?", "Create a giving link"],
  list_invoices: ["How much came in this month?", "Who has an open pledge?"],
  list_pledges: ["Show unpaid invoices", "How much came in this month?"],
  list_events: ["How are our fundraising campaigns doing?", "How much came in this month?"],
  list_fundraising_campaigns: ["Which giving link has collected the most?", org("Write an email to our donors")],
  email_campaign_results: [org("Write an email to our donors"), "Who hasn't given in 90 days?"],
  prepare_giving_link: [org("Write an email to share the link"), "Which giving link has collected the most?"],
  prepare_email_campaign: [org("How did our last emails do?"), "Who hasn't given in 90 days?"],
};

const REPORT_NEXT: Suggestion[] = ["Which giving link has collected the most?", report("Giving link report for last month"), "How much came in this month?"];

const MAX = 3;

export function suggestNext(auth: MerchantAuthContext, toolsThatWorked: string[], question: string): string[] {
  const may: Record<Needs, boolean> = { export: hasPermission(auth, "canExportReports"), orgLevel: auth.role === "owner" || auth.role === "admin" };
  const asked = question.trim().toLowerCase().replace(/[?.!]+$/, "");
  const picked = new Set<string>();
  // The last lookup is usually the one the answer is about.
  for (const tool of [...toolsThatWorked].reverse()) {
    for (const s of tool === "prepare_report" ? REPORT_NEXT : (NEXT[tool] ?? [])) {
      const text = typeof s === "string" ? s : may[s.needs] ? s.ask : null;
      if (text && text.toLowerCase().replace(/[?.!]+$/, "") !== asked) picked.add(text);
    }
  }
  return [...picked].slice(0, MAX);
}
