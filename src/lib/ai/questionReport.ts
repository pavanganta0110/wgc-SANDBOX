/** The WGC admin view of what organizations ask the assistant. Read-only. */
import { AI_ACTION, PRICES, costOf, monthStart } from "./usageLimit";
import { prisma } from "@/lib/prisma";
import { AREA_TOOLS } from "./areaTools";
import { CHAT_TOOLS } from "./chatTools";
import { HELP_ARTICLES } from "./helpArticles";
import { RECORD_TOOLS } from "./recordTools";

const LOOKUPS: Record<string, string> = {
  giving_totals: "Giving totals",
  find_donor: "A donor's giving",
  lapsed_donors: "Who stopped giving",
  list_payments: "Payments",
  list_recurring: "Recurring gifts",
  list_deposits: "Deposits",
  list_events: "Events",
  list_pledges: "Pledges",
  list_invoices: "Invoices",
  list_refunds: "Refunds",
  list_disputes: "Disputes",
  list_bank_returns: "Bank returns",
  list_settlements: "Settlements",
  giving_link_results: "Giving link results",
  fund_totals: "Totals by fund",
  list_fundraising_campaigns: "Fundraising campaigns",
  list_auctions: "Auctions",
  list_text_keywords: "Text to give",
  list_merchandise_orders: "Merchandise orders",
  email_campaign_results: "Email campaign results",
  list_team: "Team members",
  billing_plan: "Billing plan",
  student_balances: "Student balances",
  prepare_giving_link: "Create a giving link",
  prepare_report: "Download a report",
  prepare_fund: "Create a fund",
  prepare_donor_note: "Add a donor note",
  prepare_email_campaign: "Write a donor email",
};

/** What the assistant can check right now, built from the lookups and articles themselves. */
export function assistantCatalog() {
  return {
    lookups: [...CHAT_TOOLS, ...RECORD_TOOLS, ...AREA_TOOLS].map((t) => ({ name: LOOKUPS[t.name] ?? t.name, answers: t.description ?? "" })),
    articles: Object.values(HELP_ARTICLES).map((a) => a.about),
  };
}

export interface ModelUsage {
  model: string;
  questions: number;
  inputTokens: number;
  outputTokens: number;
  costDollars: number;
}

function summarizeUsage(rows: { metadata: unknown }[]): ModelUsage[] {
  return Object.entries(PRICES).flatMap(([id, price]) => {
    // Questions asked before tokens were recorded are left out rather than counted as free.
    const counted = rows
      .map((r) => (r.metadata ?? {}) as Record<string, unknown>)
      .filter((m) => m.model === id && typeof m.inputTokens === "number" && typeof m.outputTokens === "number");
    if (counted.length === 0) return [];
    const inputTokens = counted.reduce((sum, m) => sum + (m.inputTokens as number), 0);
    const outputTokens = counted.reduce((sum, m) => sum + (m.outputTokens as number), 0);
    return [{ model: price.name, questions: counted.length, inputTokens, outputTokens, costDollars: (inputTokens * price.input + outputTokens * price.output) / 1_000_000 }];
  });
}

export interface QuestionReport {
  usage: ModelUsage[];
  questions: number;
  organizations: number;
  topics: { topic: string; count: number; down: number }[];
  ratings: { up: number; down: number };
  unanswered: { area: string; summary: string; count: number }[];
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function summarizeQuestions(rows: { churchId: string; metadata: unknown }[]): QuestionReport {
  const topics = new Map<string, number>();
  const unanswered = new Map<string, { area: string; summary: string; count: number }>();
  const marked = new Map<string, number>();
  const ratings = { up: 0, down: 0 };
  const count = (topic: string, down: boolean) => {
    topics.set(topic, (topics.get(topic) ?? 0) + 1);
    if (down) marked.set(topic, (marked.get(topic) ?? 0) + 1);
  };

  for (const row of rows) {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const asked = new Set<string>();
    const down = meta.rating === "down";
    if (down) ratings.down++;
    else if (meta.rating === "up") ratings.up++;
    for (const tool of strings(meta.toolsUsed)) if (Object.hasOwn(LOOKUPS, tool)) asked.add(LOOKUPS[tool]);
    for (const id of strings(meta.helpTopics)) if (Object.hasOwn(HELP_ARTICLES, id)) asked.add(`How to: ${HELP_ARTICLES[id].about}`);

    const missed = Array.isArray(meta.unanswered) ? (meta.unanswered as { area?: unknown; summary?: unknown }[]) : [];
    for (const m of missed) {
      const area = String(m?.area ?? "other");
      const summary = String(m?.summary ?? "");
      const key = `${area}|${summary.toLowerCase()}`;
      const entry = unanswered.get(key) ?? { area, summary, count: 0 };
      entry.count++;
      unanswered.set(key, entry);
    }

    if (asked.size === 0 && missed.length === 0) count("Other (a short reply or a screen link)", down);
    asked.forEach((topic) => count(topic, down));
  }

  return {
    usage: summarizeUsage(rows),
    questions: rows.length,
    organizations: new Set(rows.map((r) => r.churchId)).size,
    ratings,
    topics: [...topics].map(([topic, n]) => ({ topic, count: n, down: marked.get(topic) ?? 0 })).sort((a, b) => b.count - a.count),
    unanswered: [...unanswered.values()].sort((a, b) => b.count - a.count).slice(0, 100),
  };
}

export const REPORT_ROW_LIMIT = 5000;

export async function loadQuestionReport(days: number, now = Date.now()): Promise<QuestionReport> {
  const since = new Date(now - days * 86_400_000);
  const rows = await prisma.dashboardAuditLog.findMany({
    where: { action: AI_ACTION, createdAt: { gte: since } },
    select: { churchId: true, metadata: true },
    orderBy: { createdAt: "desc" },
    take: REPORT_ROW_LIMIT,
  });
  // Rows still being answered, or that failed, say nothing about what was asked.
  return summarizeQuestions(rows.filter((r) => !(r.metadata as { pending?: boolean } | null)?.pending));
}

export interface OrgUsage {
  id: string;
  name: string;
  questions: number;
  costDollars: number;
}

/** This month's use per organization, costliest first: the same sum the limit is checked against. */
export async function loadOrgUsage(now = new Date()): Promise<OrgUsage[]> {
  const rows = await prisma.dashboardAuditLog.findMany({ where: { action: AI_ACTION, createdAt: { gte: monthStart(now) } }, select: { churchId: true, metadata: true } });
  const byOrg = new Map<string, { questions: number; costDollars: number }>();
  for (const row of rows) {
    const org = byOrg.get(row.churchId) ?? { questions: 0, costDollars: 0 };
    org.questions++;
    org.costDollars += costOf(row.metadata);
    byOrg.set(row.churchId, org);
  }
  const churches = await prisma.church.findMany({ where: { id: { in: [...byOrg.keys()] } }, select: { id: true, name: true } });
  const names = new Map(churches.map((c) => [c.id, c.name]));
  return [...byOrg].map(([id, use]) => ({ id, name: names.get(id) ?? id, ...use })).sort((a, b) => b.costDollars - a.costDollars);
}

export interface AddonSubscriber {
  name: string;
  status: "Free week" | "Active" | "Payment failed" | "Cancelled, still running" | "Cancelled" | "Not started";
  /** ISO day: the free week ends / the access ends. */
  until: string | null;
  questionsThisMonth: number;
  costDollars: number;
  paidDollars: number;
}

export interface AddonSubscriberReport {
  rows: AddonSubscriber[];
  counts: { total: number; freeWeek: number; paying: number; pastDue: number; cancelledRunning: number };
  paidDollars: number;
  costDollars: number;
}

/** Everyone who has the Ask WGC add-on, what they paid this month, and what their questions cost WGC this month. */
export async function loadAddonSubscribers(now = new Date()): Promise<AddonSubscriberReport> {
  const [subs, usage, charges] = await Promise.all([
    prisma.aiAddonSubscription.findMany({ where: { status: { not: "NOT_STARTED" } }, orderBy: { createdAt: "asc" } }),
    loadOrgUsage(now),
    prisma.billingCharge.findMany({ where: { chargeType: "AI_ADDON_SUBSCRIPTION", status: "SUCCEEDED", succeededAt: { gte: monthStart(now) } }, select: { organizationId: true, amountCents: true } }),
  ]);
  const churches = await prisma.church.findMany({ where: { id: { in: subs.map((x) => x.organizationId) } }, select: { id: true, name: true } });
  const names = new Map(churches.map((c) => [c.id, c.name]));
  const used = new Map(usage.map((u) => [u.id, u]));
  const paid = new Map<string, number>();
  for (const c of charges) paid.set(c.organizationId, (paid.get(c.organizationId) ?? 0) + c.amountCents / 100);

  const counts = { total: 0, freeWeek: 0, paying: 0, pastDue: 0, cancelledRunning: 0 };
  const rows: AddonSubscriber[] = subs.map((x) => {
    const inFree = x.status === "ACTIVE" && !x.lastChargeAt && !!x.trialEndsAt && x.trialEndsAt > now;
    const runningAfterCancel = x.status === "CANCELED" && !!x.accessEndsAt && x.accessEndsAt > now;
    let status: AddonSubscriber["status"];
    if (x.status === "PAST_DUE") status = "Payment failed";
    else if (inFree) status = "Free week";
    else if (x.status === "ACTIVE") status = "Active";
    else if (runningAfterCancel) status = "Cancelled, still running";
    else status = "Cancelled";
    counts.total++;
    if (status === "Free week") counts.freeWeek++;
    else if (status === "Active") counts.paying++;
    else if (status === "Payment failed") counts.pastDue++;
    else if (status === "Cancelled, still running") counts.cancelledRunning++;
    const u = used.get(x.organizationId);
    const until = inFree ? x.trialEndsAt : runningAfterCancel ? x.accessEndsAt : null;
    return {
      name: names.get(x.organizationId) ?? x.organizationId,
      status,
      until: until ? until.toISOString().slice(0, 10) : null,
      questionsThisMonth: u?.questions ?? 0,
      costDollars: u?.costDollars ?? 0,
      paidDollars: paid.get(x.organizationId) ?? 0,
    };
  });
  return {
    rows,
    counts,
    paidDollars: rows.reduce((n, r) => n + r.paidDollars, 0),
    costDollars: rows.reduce((n, r) => n + r.costDollars, 0),
  };
}
