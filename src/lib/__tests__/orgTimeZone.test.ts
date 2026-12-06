import { describe, it, expect, vi, afterEach } from "vitest";
import { resolveDateRange, resolveYearRange } from "@/lib/dateRangePresets";
import { calendarDateFilter } from "@/lib/formatDateTimeCDT";

describe("date ranges follow the organization's time zone", () => {
  afterEach(() => vi.useRealTimers());

  it("a Pacific year starts and ends at Pacific midnight", () => {
    const r = resolveYearRange(2026, "America/Los_Angeles");
    expect(r.from!.toISOString()).toBe("2026-01-01T08:00:00.000Z");
    expect(r.to!.toISOString()).toBe("2027-01-01T07:59:59.000Z");
  });

  it("stays Central when no zone is given", () => {
    expect(resolveYearRange(2026).from!.toISOString()).toBe("2026-01-01T06:00:00.000Z");
  });

  it("'today' is the organization's today", () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T06:30:00Z") });
    // 00:30 on 1 December in Chicago, still 30 November in Los Angeles.
    expect(resolveDateRange("mtd").from!.toISOString()).toBe("2026-12-01T06:00:00.000Z");
    expect(resolveDateRange("mtd", undefined, undefined, "America/Los_Angeles").from!.toISOString()).toBe("2026-11-01T07:00:00.000Z");
  });

  it("handles the day the clocks change", () => {
    const r = resolveDateRange("custom", "2026-03-08", "2026-03-08", "America/New_York");
    expect(r.from!.toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(r.to!.toISOString()).toBe("2026-03-09T03:59:59.000Z");
  });

  it("keeps offline gifts on their calendar day", () => {
    for (const zone of ["America/Chicago", "Pacific/Honolulu", "Pacific/Guam"]) {
      const r = resolveDateRange("custom", "2026-11-01", "2026-11-30", zone);
      const f = calendarDateFilter({ gte: r.from!, lte: r.to! });
      expect(f.gte!.toISOString()).toBe("2026-11-01T00:00:00.000Z");
      expect(f.lte!.toISOString()).toBe("2026-11-30T23:59:59.999Z");
    }
  });
});
