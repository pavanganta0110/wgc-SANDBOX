import { describe, it, expect, vi, beforeEach } from "vitest";

const { fundFindMany, writes } = vi.hoisted(() => ({ fundFindMany: vi.fn(), writes: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    fund: { findMany: (...a: unknown[]) => fundFindMany(...a), create: writes },
    givingLink: { findMany: vi.fn().mockResolvedValue([]), create: writes },
    givingLinkFund: { findMany: vi.fn().mockResolvedValue([]) },
    donorNote: { create: writes },
  },
}));
const donorReport = vi.fn();
vi.mock("@/lib/reporting/donorReport", () => ({ queryDonorReport: (...a: unknown[]) => donorReport(...a) }));

import { ACTION_TOOLS, runActionTool } from "../actionTools";
import { screensFor } from "../screens";

const as = (role: string) => ({ userId: "u1", churchId: "church-A", role, rawRole: role, permissionsJson: null }) as never;
const link = { title: "Youth Camp", amount_type: "fixed", amount_dollars: 50, recurring: true };

beforeEach(() => {
  vi.clearAllMocks();
  fundFindMany.mockResolvedValue([{ id: "f1", name: "Building Fund" }]);
});

describe("assistant actions", () => {
  it("prepares a giving link without writing anything", async () => {
    const { action } = await runActionTool(as("owner"), "prepare_giving_link", { ...link, fund_name: "building fund" });
    expect(action).toMatchObject({
      kind: "create",
      endpoint: "/api/merchant/giving-links",
      body: { publicTitle: "Youth Camp", amountType: "FIXED", fixedAmountCents: 5000, fundAssignments: [{ fundId: "f1", isDefault: true, displayOrder: 0 }] },
    });
    expect(fundFindMany.mock.calls[0][0].where.churchId).toBe("church-A");
    expect(writes).not.toHaveBeenCalled();
  });

  it("ignores an organization or owner supplied by the model", async () => {
    const { action } = await runActionTool(as("owner"), "prepare_giving_link", { ...link, churchId: "church-B", ownerUserId: "x" });
    expect(JSON.stringify(action)).not.toMatch(/church-B|ownerUserId/);
  });

  it("asks again for a bad amount or unknown fund", async () => {
    await expect(runActionTool(as("owner"), "prepare_giving_link", { ...link, amount_dollars: 0 })).rejects.toThrow(/amount/);
    await expect(runActionTool(as("owner"), "prepare_giving_link", { ...link, fund_name: "Nope" })).rejects.toThrow(/Building Fund/);
  });

  it("refuses what the user's role can't do", async () => {
    await expect(runActionTool(as("viewer"), "prepare_giving_link", link)).rejects.toThrow(/allowed/);
    await expect(runActionTool(as("fundraiser"), "prepare_fund", { name: "X" })).rejects.toThrow(/allowed/);
    await expect(runActionTool(as("fundraiser"), "open_screen", { href: "/merchant/settings" })).rejects.toThrow(/isn't available/);
    await expect(runActionTool(as("owner"), "open_screen", { href: "https://example.com" })).rejects.toThrow();
  });

  it("won't guess which donor a note belongs to", async () => {
    donorReport.mockResolvedValue({ totalCount: 2, rows: [{ donorId: "d1", donorName: "Ann Lee" }, { donorId: "d2", donorName: "Ann Li" }] });
    await expect(runActionTool(as("owner"), "prepare_donor_note", { donor_name: "Ann", note: "call" })).rejects.toThrow(/Several/);
  });

  it("keeps a partner frame to the partner's screens", () => {
    expect(screensFor(as("owner"), ["/merchant/donors"]).map((s) => s.href)).toEqual(["/merchant/donors"]);
  });

  it("has no tool that moves money", () => {
    expect(ACTION_TOOLS.map((t) => t.name).join(" ")).not.toMatch(/refund|charge|payment|bank|payout/);
  });
});
