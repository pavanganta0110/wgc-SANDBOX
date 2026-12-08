/**
 * "See these records": links from an answer to the screen holding the same records, with the same filters where the
 * screen has them. Worked out here from the lookups that ran, so no AI cost and the model cannot invent an address.
 * Only lookups that worked get a link, so it stays inside what this user can see.
 */
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { screensFor } from "./screens";

export interface RecordLink {
  label: string;
  href: string;
}

export interface LookupCall {
  name: string;
  input: unknown;
}

const RANGES: Record<string, [range: string, label: string]> = {
  today: ["today", "today"],
  yesterday: ["yesterday", "yesterday"],
  last_7_days: ["7d", "last 7 days"],
  last_30_days: ["30d", "last 30 days"],
  this_month: ["mtd", "this month"],
  last_month: ["prev_month", "last month"],
  this_year: ["ytd", "this year"],
  last_year: ["last_year", "last year"],
  all_time: ["all", "all time"],
};

const STATES: Record<string, [state: string, word: string]> = {
  succeeded: ["SUCCEEDED", "Successful"],
  failed: ["FAILED", "Failed"],
  pending: ["PENDING", "Pending"],
};

const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 100) : "");
const address = (path: string, params: Record<string, string | undefined>) => {
  const query = new URLSearchParams(Object.entries(params).filter((p): p is [string, string] => Boolean(p[1]))).toString();
  return query ? `${path}?${query}` : path;
};

function payments(period: unknown, status: unknown, donor: unknown): RecordLink {
  const [range, when] = RANGES[text(period)] ?? RANGES.all_time;
  const [state, word] = STATES[text(status)] ?? [undefined, undefined];
  const name = text(donor);
  return {
    label: `${word ? `${word} payments` : "Payments"}${name ? ` from ${name}` : ""}, ${when}`,
    href: address("/merchant/transactions/payments", { range, state, q: name || undefined }),
  };
}

type Build = (input: Record<string, unknown>) => RecordLink;
const screen = (label: string, href: string): Build => () => ({ label, href });

const LINKS: Record<string, Build> = {
  list_payments: (i) => payments(i.period, i.status, i.donor_name),
  // Totals also count cash and check gifts, which Payments does not list; the label says what the link shows.
  // All time is how "how many donors" is asked, and that count is on the Donors screen.
  giving_totals: (i) => (i.period === "all_time" ? { label: "Donors", href: "/merchant/donors" } : payments(i.period, "succeeded", undefined)),
  find_donor: (i) => ({ label: `Donors matching ${text(i.name)}`, href: address("/merchant/donors", { q: text(i.name) }) }),
  lapsed_donors: screen("Lapsed donor report", "/merchant/reporting"),
  list_recurring: (i) => {
    const donor = text(i.donor_name) || undefined;
    const status = text(i.status);
    if (status === "failing") return { label: "Recurring gifts needing attention", href: address("/merchant/recurring-donors", { requiresAttention: "1", search: donor }) };
    return { label: "Recurring donors", href: address("/merchant/recurring-donors", { search: donor }) };
  },
  list_refunds: screen("All refunds", "/merchant/transactions/refunds?range=all"),
  list_disputes: screen("All disputes", "/merchant/disputes?range=all"),
  list_bank_returns: screen("Bank returns", "/merchant/transactions/bank-returns?range=all"),
  list_settlements: screen("All settlements", "/merchant/settlements?range=all"),
  list_deposits: screen("All deposits", "/merchant/deposits?range=all"),
  giving_link_results: screen("Giving links", "/merchant/giving-links"),
  fund_totals: (i) => ({ label: "Totals by fund", href: i.period === "all_time" ? "/merchant/funds?range=all" : "/merchant/funds" }),
  list_pledges: screen("Pledges", "/merchant/pledges"),
  list_invoices: screen("Invoices", "/merchant/invoices"),
  list_events: screen("Events", "/merchant/events"),
  list_fundraising_campaigns: screen("Fundraising campaigns", "/merchant/campaigns"),
  list_auctions: screen("Auctions", "/merchant/auctions"),
  list_text_keywords: screen("Text to give", "/merchant/text-to-give"),
  list_merchandise_orders: screen("Merchandise orders", "/merchant/merchandise"),
  email_campaign_results: screen("Giving campaigns", "/merchant/giving-campaigns"),
  list_team: screen("Team", "/merchant/settings/team"),
  billing_plan: screen("Billing plan", "/merchant/subscription"),
  student_balances: screen("Students", "/merchant/students"),
};

const MAX = 2;

export function recordLinks(auth: MerchantAuthContext, calls: LookupCall[], embeddedMenu: string[] | null = null, alreadyLinked: string[] = []): RecordLink[] {
  const listed = new Set(screensFor(auth, embeddedMenu).map((s) => s.href));
  const links = new Map<string, RecordLink>();
  // The last lookup is usually the one the answer is about.
  for (const call of [...calls].reverse()) {
    if (!Object.hasOwn(LINKS, call.name)) continue;
    const link = LINKS[call.name]((call.input ?? {}) as Record<string, unknown>);
    const path = link.href.split("?")[0];
    // Students isn't in the screen list; the lookup itself already checked access and the partner's menu.
    if (!listed.has(path) && path !== "/merchant/students") continue;
    if (!alreadyLinked.includes(path) && !links.has(link.href)) links.set(link.href, link);
  }
  return [...links.values()].slice(0, MAX);
}
