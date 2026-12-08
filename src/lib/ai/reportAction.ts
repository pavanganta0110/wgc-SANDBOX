/**
 * "Give me last year's donor report": prepares the same definition the Reporting screen sends to its export.
 * No report data passes through the AI. The button downloads the file straight from our export route, which checks
 * the user's permission and row scope itself.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { hasPermission } from "@/lib/auth/permissions";
import { DEFAULT_DONOR_COLUMNS, DEFAULT_SOURCE_TOGGLES, type ReportDefinition } from "@/lib/reporting/types";
import { parseReportDefinition } from "@/lib/reporting/validation";
import { screensFor } from "./screens";

const TYPES = { donors: ["DONORS", "Donor report"], annual: ["ANNUAL", "Annual giving report"], lapsed: ["LAPSED", "Lapsed donor report"], recurring: ["RECURRING", "Recurring giving report"] } as const;

const PERIODS = {
  this_month: ["mtd", "This month"],
  last_month: ["prev_month", "Last month"],
  this_quarter: ["qtd", "This quarter"],
  year_to_date: ["ytd", "Year to date"],
  last_year: ["last_year", "Last year"],
  last_30_days: ["30d", "Last 30 days"],
  last_90_days: ["90d", "Last 90 days"],
  last_12_months: ["12m", "Last 12 months"],
  all_time: ["all", "All time"],
} as const;

export const REPORT_TOOL: Anthropic.Beta.BetaTool = {
  name: "prepare_report",
  description:
    "Prepare a report file with a download button: Excel or CSV, and PDF for giving_links. Use whenever the user asks for a report, an export, a spreadsheet, a PDF or a list to download. 'giving_links' is each giving link's totals and the donors who gave through it, including a separate PDF per link (set giving_link for just one; use period, or year, to limit the dates; all time if they don't say). 'donors' is each donor's giving in a period; 'annual' is one calendar year; 'lapsed' is donors who stopped giving; 'recurring' is recurring donors. If they don't say which period, use year_to_date.",
  input_schema: {
    type: "object",
    properties: {
      report: { type: "string", enum: [...Object.keys(TYPES), "giving_links"] },
      giving_link: { type: "string", description: "For giving_links: the name of one link. Leave out for every link." },
      period: { type: "string", enum: [...Object.keys(PERIODS), "custom"], description: "For the donors and giving_links reports." },
      from: { type: "string", description: "YYYY-MM-DD, when period is custom." },
      to: { type: "string", description: "YYYY-MM-DD, when period is custom." },
      year: { type: "integer", description: "For the annual report, or one calendar year of giving_links." },
      days_without_giving: { type: "integer", description: "For the lapsed report. Default 90." },
    },
    required: ["report"],
  },
};

export class ReportRequestError extends Error {}

export type DownloadFormat = "zip" | "pdf" | "xlsx" | "csv";

/** The date range for a named period, with the words shown on the card. */
function periodRange(args: Record<string, unknown>, fallback: string): { dateRange: ReportDefinition["dateRange"]; label: string } {
  const period = String(args.period ?? fallback);
  if (period === "custom") {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const from = String(args.from);
    const to = String(args.to);
    if (!day.test(from) || !day.test(to) || from > to) throw new ReportRequestError("Ask for the start and end dates.");
    return { dateRange: { key: "custom", from, to }, label: `${from} to ${to}` };
  }
  if (!Object.hasOwn(PERIODS, period)) throw new ReportRequestError("Ask which period the report should cover.");
  const [key, label] = PERIODS[period as keyof typeof PERIODS];
  return { dateRange: { key }, label };
}

export function prepareReport(auth: MerchantAuthContext, input: unknown, embeddedMenu: string[] | null, now: Date = new Date()) {
  const args = (input ?? {}) as Record<string, unknown>;
  const kind = String(args.report);
  const screen = kind === "giving_links" ? "/merchant/giving-links" : "/merchant/reporting";
  if (!hasPermission(auth, "canExportReports") || !screensFor(auth, embeddedMenu).some((s) => s.href === screen)) {
    throw new ReportRequestError("This user isn't allowed to export reports.");
  }

  if (kind === "giving_links" && !hasPermission(auth, "canViewDonors")) throw new ReportRequestError("This user isn't allowed to see donors.");

  const result = "A download button is shown under your reply. You have not seen the report's contents.";
  if (kind === "giving_links") {
    const name = typeof args.giving_link === "string" ? args.giving_link.trim().slice(0, 120) : "";
    const year = Number.isInteger(args.year) ? (args.year as number) : null;
    if (year !== null && (year < 2000 || year > 2100)) throw new ReportRequestError("Ask which year.");
    const { dateRange, label } = year !== null ? { dateRange: { key: "year" as const, year }, label: String(year) } : periodRange(args, "all_time");
    return {
      result: name
        ? "Buttons under your reply download this link and its donors as PDF, Excel or CSV. You have not seen the contents."
        : "Buttons under your reply download every link with its donors: 'Separate PDFs (ZIP)' is one PDF file for each link, and there is also one combined PDF, Excel and CSV. You have not seen the contents.",
      action: {
        kind: "download" as const,
        title: "Giving link report with donors",
        details: [["Links", name || "All giving links"], ["Period", label]] as [string, string][],
        formats: (name ? ["pdf", "xlsx", "csv"] : ["zip", "pdf", "xlsx", "csv"]) as DownloadFormat[],
        endpoint: "/api/merchant/giving-links/report",
        body: { ...(name ? { name } : {}), ...(dateRange.key === "all" ? {} : { dateRange }) } as Record<string, unknown>,
      },
    };
  }
  if (!Object.hasOwn(TYPES, kind)) throw new ReportRequestError("Ask which report: donors, annual, lapsed, recurring or giving links.");
  const [reportType, title] = TYPES[kind as keyof typeof TYPES];

  let dateRange: ReportDefinition["dateRange"] = { key: "all" };
  let detail: [string, string] = ["Period", "All time"];
  let lapsedDays: number | undefined;

  if (reportType === "ANNUAL") {
    const year = Number.isInteger(args.year) ? (args.year as number) : now.getFullYear();
    dateRange = { key: "year", year };
    detail = ["Year", String(year)];
  } else if (reportType === "LAPSED") {
    lapsedDays = Number.isInteger(args.days_without_giving) ? (args.days_without_giving as number) : 90;
    detail = ["No gift in", `${lapsedDays} days`];
  } else if (reportType === "DONORS") {
    const chosen = periodRange(args, "year_to_date");
    dateRange = chosen.dateRange;
    detail = ["Period", chosen.label];
  }

  let definition: ReportDefinition;
  try {
    definition = parseReportDefinition({
      reportType,
      dateRange,
      sources: DEFAULT_SOURCE_TOGGLES,
      amountCalculation: "NET",
      columns: DEFAULT_DONOR_COLUMNS,
      filters: lapsedDays ? { segmentParams: { lapsedDays } } : {},
      sortBy: "DATE",
      sortDirection: "desc",
      page: 1,
      pageSize: 50,
    });
  } catch {
    throw new ReportRequestError("Those report settings aren't valid. Ask the user again.");
  }

  return {
    result,
    action: { kind: "download" as const, title, details: [detail], endpoint: "/api/merchant/reporting/export", body: { definition } as Record<string, unknown> },
  };
}
