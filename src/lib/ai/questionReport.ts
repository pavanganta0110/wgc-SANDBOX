/** The WGC admin view of what organizations ask the assistant. Read-only. */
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

/** List prices in dollars per million tokens (prompts under 100K). The Anthropic Console has the actual bill. */
const PRICES = { haiku: { name: "Quick (Haiku)", input: 0.1, output: 0.5 }, sonnet: { name: "Detailed (Sonnet)", input: 2, output: 10 } };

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
  topics: { topic: string; count: number }[];
  unanswered: { area: string; summary: string; count: number }[];
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function summarizeQuestions(rows: { churchId: string; metadata: unknown }[]): QuestionReport {
  const topics = new Map<string, number>();
  const unanswered = new Map<string, { area: string; summary: string; count: number }>();
  const count = (topic: string) => topics.set(topic, (topics.get(topic) ?? 0) + 1);

  for (const row of rows) {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const asked = new Set<string>();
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

    if (asked.size === 0 && missed.length === 0) count("Other (a short reply or a screen link)");
    asked.forEach(count);
  }

  return {
    usage: summarizeUsage(rows),
    questions: rows.length,
    organizations: new Set(rows.map((r) => r.churchId)).size,
    topics: [...topics].map(([topic, n]) => ({ topic, count: n })).sort((a, b) => b.count - a.count),
    unanswered: [...unanswered.values()].sort((a, b) => b.count - a.count).slice(0, 100),
  };
}

export const REPORT_ROW_LIMIT = 5000;

export async function loadQuestionReport(days: number, now = Date.now()): Promise<QuestionReport> {
  const since = new Date(now - days * 86_400_000);
  const rows = await prisma.dashboardAuditLog.findMany({
    where: { action: "AI_CHAT_ASKED", createdAt: { gte: since } },
    select: { churchId: true, metadata: true },
    orderBy: { createdAt: "desc" },
    take: REPORT_ROW_LIMIT,
  });
  return summarizeQuestions(rows);
}
