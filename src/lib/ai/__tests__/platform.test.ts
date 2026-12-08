import { describe, it, expect, vi } from "vitest";

const db = vi.hoisted(() => ({ church: { findMany: vi.fn() }, $queryRaw: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { resolveAdminPeriod } from "@/lib/admin/platformMetrics";
import { runPlatformTool } from "../platformChat";

const now = new Date("2026-12-07T12:00:00Z");
const iso = (d: Date | null) => d?.toISOString().slice(0, 10);

describe("calendar month ranges", () => {
  it("this month compares with the same days of last month", () => {
    const p = resolveAdminPeriod("this_month", now);
    expect([iso(p.from), iso(p.to)]).toEqual(["2026-12-01", "2026-12-07"]);
    expect([iso(p.previous!.from), iso(p.previous!.to)]).toEqual(["2026-11-01", "2026-11-07"]);
  });

  it("last month is the whole month and nothing after it", () => {
    const p = resolveAdminPeriod("last_month", now);
    expect([p.from!.toISOString(), p.to.toISOString()]).toEqual(["2026-11-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z"]);
    expect(iso(p.previous!.from)).toBe("2026-10-01");
  });

  it("a longer month never makes the comparison run into this month", () => {
    const p = resolveAdminPeriod("this_month", new Date("2026-03-31T12:00:00Z"));
    expect(p.previous!.to.toISOString()).toBe("2026-03-01T00:00:00.000Z");
  });
});

describe("admin assistant tools", () => {
  it("reports one organization's totals, and zero when it has none", async () => {
    db.church.findMany.mockResolvedValue([{ id: "a", name: "Grace" }, { id: "b", name: "Grace Two" }]);
    db.$queryRaw.mockResolvedValue([{ church_id: "a", amount: BigInt(12500), count: BigInt(3) }]);
    expect(await runPlatformTool("organization_report", { name: "grace", period: "last_month" }, now)).toEqual({
      period: "Last month",
      organizations: [
        { name: "Grace", transactions: 3, amount: "$125.00" },
        { name: "Grace Two", transactions: 0, amount: "$0.00" },
      ],
    });
  });

  it("rejects a bad period or an unknown tool", async () => {
    await expect(runPlatformTool("platform_report", { period: "forever" }, now)).rejects.toThrow("period must be");
    await expect(runPlatformTool("delete_everything", {}, now)).rejects.toThrow("Unknown tool");
  });
});
