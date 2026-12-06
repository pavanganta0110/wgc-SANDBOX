/**
 * Formats a date/time fixed to America/Chicago (CDT/CST), independent of
 * the server or browser's local timezone — used on tables where the column
 * header itself states "(CDT)" so every row needs to actually be in that
 * zone, not whatever machine happens to render it.
 */
export function formatDateTimeCDT(date: Date | string | null | undefined): string {
  if (!date) return "—";
  return new Date(date).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Chicago",
  });
}

export function formatDateCDT(date: Date | string | null | undefined): string {
  if (!date) return "—";
  return new Date(date).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/Chicago",
  });
}

/**
 * For calendar-date-only fields with no real intraday meaning — e.g.
 * WgcSubscription.nextChargeAt, built from Finix's next_billing_date
 * {year, month, day} object via Date.UTC(year, month - 1, day), always
 * midnight UTC. Formatting a UTC-midnight timestamp with formatDateCDT
 * (or any timeZone-converting formatter) shifts it back into the PREVIOUS
 * calendar day for any US timezone — confirmed: a subscription's next
 * charge on Aug 24 displayed as "Aug 23" in Central time. Reads the UTC
 * date components directly instead of converting to a named zone, so the
 * calendar date shown always matches the calendar date Finix actually
 * reported, regardless of viewer timezone.
 */
export function formatCalendarDateUTC(date: Date | string | null | undefined): string {
  if (!date) return "—";
  return new Date(date).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatTimeCDT(date: Date | string | null | undefined): string {
  if (!date) return "";
  return new Date(date).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Chicago",
  });
}

export const CENTRAL_TIME_ZONE = "America/Chicago";

export function datePartsIn(date: Date, timeZone: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { year: get("year"), month: get("month"), day: get("day") };
}

// Converts a wall-clock reading in a time zone into the correct UTC instant, accounting for daylight saving (the
// offset depends on the date itself, not just the zone).
function zonedWallTimeToUtc(timeZone: string, year: number, month: number, day: number, hour: number, minute: number, second: number): Date {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const wallAsUtc = (instant: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(instant));
    const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
    return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  };
  const first = utcGuess + (utcGuess - wallAsUtc(utcGuess));
  // Second pass for a day on which the clocks change between the guess and the answer.
  return new Date(first + (utcGuess - wallAsUtc(first)));
}

export function centralDateParts(date: Date): { year: number; month: number; day: number } {
  return datePartsIn(date, CENTRAL_TIME_ZONE);
}

/** Start of the calendar day (00:00:00) as observed in the time zone, returned as a UTC Date. */
export function startOfDayIn(date: Date, timeZone: string): Date {
  const { year, month, day } = datePartsIn(date, timeZone);
  return zonedWallTimeToUtc(timeZone, year, month, day, 0, 0, 0);
}

/** End of the calendar day (23:59:59) as observed in the time zone, returned as a UTC Date. */
export function endOfDayIn(date: Date, timeZone: string): Date {
  const { year, month, day } = datePartsIn(date, timeZone);
  return zonedWallTimeToUtc(timeZone, year, month, day, 23, 59, 59);
}

/** Central-time day boundaries, for screens and jobs that are not organization-specific. */
export function startOfDayCentral(date: Date): Date {
  return startOfDayIn(date, CENTRAL_TIME_ZONE);
}

export function endOfDayCentral(date: Date): Date {
  return endOfDayIn(date, CENTRAL_TIME_ZONE);
}

/**
 * Some dates are calendar days with no time of day (an offline gift "dated 1 January"), stored as UTC midnight.
 * Filtering them with a time zone's instants would drop the first day and take in the day after the last, so the
 * bounds are turned back into calendar days. A bound that is not a day boundary (such as "now") is left alone.
 */
export function calendarDateFilter<T extends { gte?: Date; lte?: Date }>(filter: T): T {
  const halfDay = 12 * 60 * 60 * 1000;
  const utcDay = (d: Date, end: boolean) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), ...(end ? ([23, 59, 59, 999] as const) : ([0, 0, 0, 0] as const))));
  const out: T = { ...filter };
  if (filter.gte) out.gte = utcDay(new Date(filter.gte.getTime() + halfDay), false);
  if (filter.lte && filter.lte.getUTCMinutes() % 15 === 14 && filter.lte.getUTCSeconds() === 59) out.lte = utcDay(new Date(filter.lte.getTime() - halfDay), true);
  const unchanged = out.gte?.getTime() === filter.gte?.getTime() && out.lte?.getTime() === filter.lte?.getTime();
  return unchanged ? filter : out;
}
