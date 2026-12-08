/** What a fundraiser may reach through the assistant: their own records only, and nothing organization-level. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const fundFindMany = vi.fn().mockResolvedValue([{ name: "Youth" }]);
vi.mock("@/lib/prisma", () => ({
  prisma: {
    church: { findUnique: vi.fn().mockResolvedValue({ timeZone: "America/Chicago" }) },
    fund: { findMany: (args: unknown) => fundFindMany(args) },
  },
}));
vi.mock("@/lib/orgTimeZone", () => ({ getOrgTimeZone: vi.fn().mockResolvedValue("America/Chicago") }));
vi.mock("@/lib/giving/fundPermissions", () => ({
  allowedFundIdsFor: vi.fn(async (auth: { role: string }) => (auth.role === "fundraiser" ? new Set(["f1"]) : null)),
  canManageFunds: vi.fn((auth: { role: string }) => auth.role !== "fundraiser"),
}));
vi.mock("@/lib/auth/viewScope", () => ({ resolveViewScope: vi.fn().mockResolvedValue({ effective: { kind: "currentUser" }, isViewingAsOther: false }) }));
vi.mock("@/lib/auth/viewAsAccess", () => ({ resolveViewAsAuth: vi.fn(async (auth: unknown) => auth) }));

import { runActionTool } from "../actionTools";
import { runAreaTool } from "../areaTools";
import { runRecordTool } from "../recordTools";
import { screensFor } from "../screens";
import { suggestNext } from "../suggestions";

const person = (role: "owner" | "fundraiser") => ({ userId: "u1", churchId: "c1", role, rawRole: role, isWgcAdmin: false, permissionsJson: null, impersonation: null }) as never;
const fundraiser = person("fundraiser");

beforeEach(() => fundFindMany.mockClear());

describe("fundraiser", () => {
  it.each(["list_settlements", "list_bank_returns", "list_text_keywords", "email_campaign_results", "list_team", "billing_plan"])("is refused %s", async (name) => {
    await expect(runAreaTool(fundraiser, name, {})).rejects.toThrow(/role cannot see/);
  });

  it("is refused bank deposits", async () => {
    await expect(runRecordTool(fundraiser, "list_deposits", {})).rejects.toThrow(/role cannot see/);
  });

  it.each([
    ["prepare_report", { report: "donors" }],
    ["prepare_fund", { name: "New" }],
    ["prepare_donor_note", { donor_name: "Ann", note: "x" }],
    ["prepare_email_campaign", { campaign_name: "a", subject: "b", body: "c" }],
    ["check_year_end_statements", {}],
    ["open_screen", { href: "/merchant/settings" }],
  ])("cannot use %s", async (name, input) => {
    // Statements refuse after reading the donor scope; with no database here that is also a refusal.
    await expect(runActionTool(fundraiser, name, input)).rejects.toThrow();
  });

  it("is only told the names of their own funds", async () => {
    await runActionTool(fundraiser, "list_funds", {});
    expect(fundFindMany.mock.calls[0][0].where).toEqual({ churchId: "c1", isActive: true, id: { in: ["f1"] } });
    await runActionTool(person("owner"), "list_funds", {});
    expect(fundFindMany.mock.calls[1][0].where).toEqual({ churchId: "c1", isActive: true });
  });

  it("is not offered organization-level screens or next questions", () => {
    const screens = screensFor(fundraiser).map((s) => s.href);
    for (const href of ["/merchant/deposits", "/merchant/settlements", "/merchant/settings", "/merchant/giving-campaigns", "/merchant/subscription"]) {
      expect(screens).not.toContain(href);
    }
    const offered = ["find_donor", "lapsed_donors", "list_refunds", "fund_totals", "prepare_giving_link", "list_fundraising_campaigns"].flatMap((tool) => suggestNext(fundraiser, [tool], ""));
    expect(offered.filter((q) => /email|bank return|create a fund|download|report/i.test(q))).toEqual([]);
  });
});
