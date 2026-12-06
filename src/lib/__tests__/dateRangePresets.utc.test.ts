import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { resolveDateRange, resolveYearRange } from "@/lib/dateRangePresets";

/** Hosting runs in UTC; every boundary is still a Central-time calendar day. */
describe("date ranges on a UTC server", () => {
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "UTC";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T18:00:00Z"));
  });
  afterAll(() => {
    process.env.TZ = zone;
    vi.useRealTimers();
  });
  const iso = (key: string, from?: string, to?: string) => {
    const r = resolveDateRange(key, from, to);
    return [r.from?.toISOString(), r.to?.toISOString()];
  };

  it.each([
    ["prev_month", "2026-11-01T05:00:00.000Z", "2026-12-01T05:59:59.000Z"],
    ["mtd", "2026-12-01T06:00:00.000Z", "2026-12-06T05:59:59.000Z"],
    ["qtd", "2026-10-01T05:00:00.000Z", "2026-12-06T05:59:59.000Z"],
    ["ytd", "2026-01-01T06:00:00.000Z", "2026-12-06T05:59:59.000Z"],
    ["last_year", "2025-01-01T06:00:00.000Z", "2026-01-01T05:59:59.000Z"],
    ["3m", "2026-09-05T05:00:00.000Z", "2026-12-06T05:59:59.000Z"],
    ["this_week", "2026-11-29T06:00:00.000Z", "2026-12-06T05:59:59.000Z"],
  ])("%s", (key, from, to) => expect(iso(key)).toEqual([from, to]));

  it("takes picked dates as those days", () => expect(iso("custom", "2026-11-01", "2026-11-30")).toEqual(["2026-11-01T05:00:00.000Z", "2026-12-01T05:59:59.000Z"]));
  it("covers a whole calendar year", () => expect(resolveYearRange(2025).from?.toISOString()).toBe("2025-01-01T06:00:00.000Z"));
});
