import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  aiAddonSubscription: { findMany: vi.fn() },
  billingCharge: { findMany: vi.fn() },
  church: { findMany: vi.fn() },
  dashboardAuditLog: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { loadAddonSubscribers } from "../questionReport";

const now = new Date("2026-12-15T12:00:00Z");
const DAY = 86_400_000;
const sub = (over: object) => ({ organizationId: "o1", status: "ACTIVE", lastChargeAt: null, trialEndsAt: null, accessEndsAt: null, ...over });

beforeEach(() => {
  vi.resetAllMocks();
  db.dashboardAuditLog.findMany.mockResolvedValue([]);
  db.billingCharge.findMany.mockResolvedValue([]);
  db.church.findMany.mockResolvedValue([{ id: "o1", name: "Grace" }, { id: "o2", name: "Hope" }, { id: "o3", name: "Joy" }, { id: "o4", name: "Faith" }]);
});

describe("Ask WGC subscribers", () => {
  it("tells apart the free week, paying, payment failed, and cancelled orgs", async () => {
    db.aiAddonSubscription.findMany.mockResolvedValue([
      sub({ organizationId: "o1", trialEndsAt: new Date(now.getTime() + 3 * DAY) }),
      sub({ organizationId: "o2", lastChargeAt: new Date(now.getTime() - DAY), trialEndsAt: new Date(now.getTime() - 5 * DAY) }),
      sub({ organizationId: "o3", status: "PAST_DUE" }),
      sub({ organizationId: "o4", status: "CANCELED", accessEndsAt: new Date(now.getTime() + 10 * DAY) }),
    ]);
    const r = await loadAddonSubscribers(now);
    expect(r.rows.map((x) => x.status)).toEqual(["Free week", "Active", "Payment failed", "Cancelled, still running"]);
    expect(r.counts).toEqual({ total: 4, freeWeek: 1, paying: 1, pastDue: 1, cancelledRunning: 1 });
    expect(r.rows[0].until).toBe("2026-12-18");
  });

  it("adds up what each org paid this month, and leaves out orgs that never started", async () => {
    db.aiAddonSubscription.findMany.mockResolvedValue([sub({ lastChargeAt: now })]);
    db.billingCharge.findMany.mockResolvedValue([{ organizationId: "o1", amountCents: 1500 }]);
    const r = await loadAddonSubscribers(now);
    expect(r.paidDollars).toBe(15);
    expect(db.aiAddonSubscription.findMany.mock.calls[0][0].where).toEqual({ status: { not: "NOT_STARTED" } });
    expect(db.billingCharge.findMany.mock.calls[0][0].where).toMatchObject({ chargeType: "AI_ADDON_SUBSCRIPTION", status: "SUCCEEDED" });
  });

  it("is empty when no one has added it", async () => {
    db.aiAddonSubscription.findMany.mockResolvedValue([]);
    expect(await loadAddonSubscribers(now)).toMatchObject({ rows: [], paidDollars: 0, costDollars: 0 });
  });
});
