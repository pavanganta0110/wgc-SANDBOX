/**
 * The only data the dashboard chat can reach. Read-only, built on the Reporting
 * engine so tenant isolation and fundraiser scoping are the same as the reports
 * screen. The organization always comes from the session, never from the model.
 * Results go to the AI provider, so they carry names, amounts and dates only:
 * no email, phone, address or payment details.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { resolveScopedDonorIds } from "@/lib/auth/scopes";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { prisma } from "@/lib/prisma";
import { formatCents } from "@/lib/format";
import { queryDonorReport } from "@/lib/reporting/donorReport";
import { queryLapsedDonorReport } from "@/lib/reporting/lapsedReport";
import { DEFAULT_SOURCE_TOGGLES, MAX_AGGREGATED_DONORS, type DateRangeKey, type ReportDefinition } from "@/lib/reporting/types";

const PERIODS = {
  this_month: "mtd",
  last_month: "prev_month",
  this_year: "ytd",
  last_year: "last_year",
  all_time: "all",
} as const satisfies Record<string, DateRangeKey>;
type Period = keyof typeof PERIODS;

const periodSchema = { type: "string" as const, enum: Object.keys(PERIODS) };

export const CHAT_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "find_donor",
    description: "Look up donors by name and get what each gave in a period and over all time, with first and last gift dates.",
    input_schema: {
      type: "object",
      properties: { name: { type: "string", description: "Full or partial donor name." }, period: periodSchema },
      required: ["name", "period"],
    },
  },
  {
    name: "lapsed_donors",
    description: "Donors who gave before but not within the last N days, largest lifetime giving first (top 10 plus the total count).",
    input_schema: {
      type: "object",
      properties: { days: { type: "integer", minimum: 30, maximum: 1095 } },
      required: ["days"],
    },
  },
  {
    name: "giving_totals",
    description: "Total given, number of gifts, how many donors gave and the 5 largest donors for a period, plus how many donors are on file. For \"how many donors\", use period all_time and give both numbers.",
    input_schema: { type: "object", properties: { period: periodSchema }, required: ["period"] },
  },
];

const TOTALS_NOTE = "Amounts are after refunds and returns and cover gifts linked to a donor record.";

function definition(overrides: Partial<ReportDefinition>): ReportDefinition {
  return {
    reportType: "DONORS",
    dateRange: { key: "all" },
    sources: DEFAULT_SOURCE_TOGGLES,
    amountCalculation: "NET",
    columns: ["donorName"],
    filters: {},
    sortBy: "LIFETIME_GIVING",
    sortDirection: "desc",
    page: 1,
    pageSize: 10,
    ...overrides,
  };
}

/** A name field sometimes holds an email or phone number; those never leave. */
export function safeName(name: string | null): string {
  if (!name?.trim() || name.includes("@") || name.replace(/\D/g, "").length >= 7) return "Unnamed donor";
  return name.trim();
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

function parsePeriod(value: unknown): Period {
  if (typeof value === "string" && Object.hasOwn(PERIODS, value)) return value as Period;
  throw new Error("Unknown period");
}

export async function runChatTool(auth: MerchantAuthContext, name: string, input: unknown): Promise<unknown> {
  const args = (input ?? {}) as Record<string, unknown>;

  if (name === "find_donor") {
    const search = typeof args.name === "string" ? args.name.trim().slice(0, 100) : "";
    if (search.length < 2) throw new Error("A donor name is required");
    const period = parsePeriod(args.period);
    const lifetime = await queryDonorReport(auth, definition({ filters: { search }, pageSize: 5 }));
    const inPeriod =
      period === "all_time"
        ? lifetime
        : await queryDonorReport(auth, definition({ filters: { search }, dateRange: { key: PERIODS[period] }, pageSize: MAX_AGGREGATED_DONORS }));
    const byId = new Map(inPeriod.rows.map((r) => [r.donorId, r]));
    return {
      matches: lifetime.totalCount,
      note: TOTALS_NOTE,
      donors: lifetime.rows.map((r) => {
        const p = byId.get(r.donorId);
        const gave = p && p.periodGivingCents > 0 ? p : null;
        return {
          name: safeName(r.donorName),
          period,
          givenInPeriod: formatCents(gave?.periodGivingCents ?? 0),
          giftsInPeriod: gave?.donationCount ?? 0,
          givenAllTime: formatCents(r.lifetimeGivingCents),
          giftsAllTime: r.donationCount,
          firstGift: day(r.firstDonationDate),
          lastGift: day(r.lastDonationDate),
        };
      }),
    };
  }

  if (name === "lapsed_donors") {
    const days = Math.min(1095, Math.max(30, Math.floor(Number(args.days) || 90)));
    const result = await queryLapsedDonorReport(auth, days, definition({}));
    return {
      days,
      totalLapsed: result.totalCount,
      partial: result.truncated,
      donors: result.rows.map((r) => ({
        name: safeName(r.donorName),
        lastGift: day(r.lastDonationDate),
        givenAllTime: formatCents(r.lifetimeGivingCents),
      })),
    };
  }

  if (name === "giving_totals") {
    const period = parsePeriod(args.period);
    const result = await queryDonorReport(
      auth,
      definition({ dateRange: { key: PERIODS[period] }, sortBy: "AMOUNT", pageSize: MAX_AGGREGATED_DONORS }),
    );
    const givers = result.rows.filter((r) => r.periodGivingCents > 0);
    const scoped = await resolveScopedDonorIds(auth, await resolveViewScope(auth));
    return {
      period,
      total: formatCents(givers.reduce((sum, r) => sum + r.periodGivingCents, 0)),
      gifts: givers.reduce((sum, r) => sum + r.donationCount, 0),
      donorsWhoGave: givers.length,
      // The same count as "Total Donors" on the Donors screen, which includes people with no gift yet.
      donorsOnFile: await prisma.donor.count({ where: { churchId: auth.churchId, archivedAt: null, ...(scoped ? { id: { in: scoped } } : {}) } }),
      partial: result.truncated,
      note: TOTALS_NOTE,
      topDonors: givers.slice(0, 5).map((r) => ({ name: safeName(r.donorName), given: formatCents(r.periodGivingCents) })),
    };
  }

  throw new Error(`Unknown tool ${name}`);
}
