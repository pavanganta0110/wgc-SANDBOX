import { resolveDateRange, resolveYearRange, type DateRange } from "@/lib/dateRangePresets";
import type { ReportDateRange } from "./types";

/** Turns a validated ReportDateRange into concrete from/to bounds, reusing the app's one shared date-range resolver rather than a second implementation. */
export function resolveReportDateRange(range: ReportDateRange, timeZone?: string): DateRange {
  if (range.key === "year" && range.year !== undefined) {
    return resolveYearRange(range.year, timeZone);
  }
  return resolveDateRange(range.key === "year" ? undefined : range.key, range.from, range.to, timeZone);
}

export function toPrismaDateFilter(range: DateRange): { gte: Date; lte?: Date } | undefined {
  if (!range.from) return undefined;
  return range.to ? { gte: range.from, lte: range.to } : { gte: range.from };
}

/** Jan 1 - today, in the organization's time zone. */
export function ytdRange(timeZone?: string): DateRange {
  return resolveDateRange("ytd", undefined, undefined, timeZone);
}

/** The full previous calendar year. */
export function previousYearRange(timeZone?: string): DateRange {
  return resolveDateRange("last_year", undefined, undefined, timeZone);
}
