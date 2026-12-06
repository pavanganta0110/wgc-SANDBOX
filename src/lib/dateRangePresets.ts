import { startOfDayIn, endOfDayIn, formatDateCDT, datePartsIn, CENTRAL_TIME_ZONE } from "@/lib/formatDateTimeCDT";

export interface DateRange {
  from: Date | null;
  to: Date | null;
}

// Boundaries are computed in the organization's time zone (Central when it has none), not the server's, so
// "Today"/"This Month"/etc. bucket transactions the way the organization experiences the day.

/** Noon UTC is that calendar date in every US time zone; month is 1-12 and overflow rolls over. */
const calendarDay = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day, 12));

function inZone(timeZone: string) {
  const today = () => datePartsIn(new Date(), timeZone);
  const range = (from: Date, to: Date): DateRange => ({ from: startOfDayIn(from, timeZone), to: endOfDayIn(to, timeZone) });
  const daysBack = (days: number) => {
    const t = today();
    return range(calendarDay(t.year, t.month, t.day - days), calendarDay(t.year, t.month, t.day));
  };
  const monthsBack = (months: number) => {
    const t = today();
    // 31 May minus 3 months is the last day of February, not early March.
    const lastDay = new Date(Date.UTC(t.year, t.month - months, 0)).getUTCDate();
    return range(calendarDay(t.year, t.month - months, Math.min(t.day, lastDay)), calendarDay(t.year, t.month, t.day));
  };
  const since = (year: number, month: number) => {
    const t = today();
    return range(calendarDay(year, month, 1), calendarDay(t.year, t.month, t.day));
  };
  return { today, range, daysBack, monthsBack, since };
}

/** A date picked in a calendar field ("2026-11-01") means that day, not midnight UTC (the evening before in the US). */
const parseDay = (value: string) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);

type Zone = ReturnType<typeof inZone>;

const central = inZone(CENTRAL_TIME_ZONE);

export const RANGE_PRESETS: { key: string; label: string; compute: (zone?: Zone) => DateRange }[] = [
  { key: "today", label: "Today", compute: (z = central) => z.daysBack(0) },
  {
    key: "yesterday",
    label: "Yesterday",
    compute: (z = central) => {
      const t = z.today();
      const y = calendarDay(t.year, t.month, t.day - 1);
      return z.range(y, y);
    },
  },
  { key: "7d", label: "Last 7 Days", compute: (z = central) => z.daysBack(7) },
  { key: "30d", label: "Last 30 Days", compute: (z = central) => z.daysBack(30) },
  { key: "3m", label: "Last 3 Months", compute: (z = central) => z.monthsBack(3) },
  { key: "6m", label: "Last 6 Months", compute: (z = central) => z.monthsBack(6) },
  { key: "mtd", label: "Month to date", compute: (z = central) => z.since(z.today().year, z.today().month) },
  { key: "qtd", label: "Quarter to date", compute: (z = central) => z.since(z.today().year, Math.floor((z.today().month - 1) / 3) * 3 + 1) },
  { key: "ytd", label: "Year to date", compute: (z = central) => z.since(z.today().year, 1) },
  {
    key: "prev_month",
    label: "Previous Month",
    compute: (z = central) => {
      const t = z.today();
      return z.range(calendarDay(t.year, t.month - 1, 1), calendarDay(t.year, t.month, 0));
    },
  },
  {
    key: "this_week",
    label: "This Week",
    // Back to Sunday.
    compute: (z = central) => {
      const t = z.today();
      return z.daysBack(new Date(Date.UTC(t.year, t.month - 1, t.day)).getUTCDay());
    },
  },
  { key: "90d", label: "Previous 90 Days", compute: (z = central) => z.daysBack(90) },
  { key: "12m", label: "Previous 12 Months", compute: (z = central) => z.monthsBack(12) },
  {
    key: "last_year",
    label: "Last Year",
    compute: (z = central) => {
      const year = z.today().year - 1;
      return z.range(calendarDay(year, 1, 1), calendarDay(year, 12, 31));
    },
  },
  { key: "all", label: "All Time", compute: () => ({ from: null, to: null }) },
];

/**
 * Arbitrary calendar-year bounds — powers the "select a
 * year" control on Annual Giving / Year-over-Year reports. Never hardcode
 * a list of valid years; any integer is accepted, matching how the annual
 * statement system (yearEndStatements.ts) already
 * treats taxYear as an open-ended integer.
 */
export function resolveYearRange(year: number, timeZone: string = CENTRAL_TIME_ZONE): DateRange {
  return inZone(timeZone).range(calendarDay(year, 1, 1), calendarDay(year, 12, 31));
}

export const DEFAULT_RANGE_KEY = "6m";

export function resolveDateRange(rangeKey: string | undefined, from?: string, to?: string, timeZone: string = CENTRAL_TIME_ZONE): DateRange {
  const zone = inZone(timeZone);
  if (rangeKey === "custom" && from && to) {
    return zone.range(parseDay(from), parseDay(to));
  }

  const preset = RANGE_PRESETS.find((p) => p.key === rangeKey) ?? RANGE_PRESETS.find((p) => p.key === DEFAULT_RANGE_KEY)!;
  return preset.compute(zone);
}

export function rangeLabel(rangeKey: string | undefined, from?: string, to?: string): string {
  if (rangeKey === "custom" && from && to) {
    return `${formatDateCDT(parseDay(from))} - ${formatDateCDT(parseDay(to))}`;
  }
  const preset = RANGE_PRESETS.find((p) => p.key === rangeKey);
  return preset?.label ?? RANGE_PRESETS.find((p) => p.key === DEFAULT_RANGE_KEY)!.label;
}
