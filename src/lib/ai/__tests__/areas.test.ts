import { describe, it, expect, vi, beforeEach } from "vitest";

// Every table answers every read with nothing, and records what it was asked.
const calls = vi.hoisted(() => [] as { table: string; method: string; args: unknown }[]);
vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy(
    {},
    {
      get: (_t, table: string) =>
        new Proxy(
          {},
          {
            get: (_m, method: string) => async (args: unknown) => {
              calls.push({ table, method, args });
              if (method === "count") return 0;
              if (method === "aggregate") return { _count: { _all: 0 }, _sum: { amountCents: null } };
              if (method === "findUnique" || method === "findFirst") return null;
              return [];
            },
          },
        ),
    },
  ),
}));
vi.mock("@/lib/orgTimeZone", () => ({ getOrgTimeZone: vi.fn().mockResolvedValue("America/Chicago") }));
vi.mock("@/lib/auth/viewScope", () => ({ resolveViewScope: vi.fn().mockResolvedValue({ effective: { kind: "organization" } }) }));
vi.mock("@/lib/auth/viewAsAccess", () => ({ resolveViewAsAuth: vi.fn(async (a) => a) }));
vi.mock("@/lib/auth/pageAccess", async () => {
  const { hasPermission } = await import("@/lib/auth/permissions");
  return {
    hasPermissionAsViewed: vi.fn(async (a, p) => hasPermission(a, p)),
    allowedAsViewed: vi.fn(async (a, check) => check(a)),
    viewedContext: vi.fn(async (a) => a),
    canReadOrganizationData: vi.fn((a) => a.role === "owner" || a.role === "admin"),
  };
});
vi.mock("@/lib/campaigns/campaignAccess", () => ({ campaignVisibilityWhere: vi.fn().mockResolvedValue({}) }));

import { AREA_TOOLS, runAreaTool } from "../areaTools";

const auth = (role: string) => ({ role, rawRole: role, userId: `${role}-1`, churchId: "church-A", permissionsJson: null }) as never;

beforeEach(() => (calls.length = 0));

describe("area lookups", () => {
  it("none takes an organization from the model", () => {
    for (const tool of AREA_TOOLS) expect(JSON.stringify(tool.input_schema)).not.toMatch(/church|organization|merchant/i);
  });

  it("every one runs for an owner and only ever reads the signed-in organization", async () => {
    for (const tool of AREA_TOOLS) {
      calls.length = 0;
      await runAreaTool(auth("owner"), tool.name, { churchId: "church-B", name: "x" });
      expect(calls.length, tool.name).toBeGreaterThan(0);
      for (const call of calls) {
        const text = JSON.stringify(call.args);
        expect(call.method, tool.name).not.toMatch(/create|update|delete|upsert|execute/i);
        expect(text, `${tool.name} ${call.table}`).toContain("church-A");
        expect(text).not.toContain("church-B");
      }
    }
  });

  it.each(["list_bank_returns", "list_settlements", "email_campaign_results", "list_team", "billing_plan", "list_text_keywords"])(
    "a fundraiser cannot use %s",
    async (tool) => {
      await expect(runAreaTool(auth("fundraiser"), tool, {})).rejects.toThrow("cannot see that");
      expect(calls).toEqual([]);
    },
  );

  it("an area a partner hides stays hidden", async () => {
    await expect(runAreaTool(auth("owner"), "list_refunds", {}, ["/merchant/donors"])).rejects.toThrow("isn't available");
    expect(calls).toEqual([]);
  });
});
