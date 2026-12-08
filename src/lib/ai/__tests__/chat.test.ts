import { describe, it, expect, vi, beforeEach } from "vitest";

const donorReport = vi.fn();
const lapsedReport = vi.fn();
vi.mock("@/lib/reporting/donorReport", () => ({ queryDonorReport: (...a: unknown[]) => donorReport(...a) }));
const donorCount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { donor: { count: donorCount } } }));
vi.mock("@/lib/auth/viewScope", () => ({ resolveViewScope: vi.fn().mockResolvedValue({}) }));
vi.mock("@/lib/auth/scopes", () => ({ resolveScopedDonorIds: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/reporting/lapsedReport", () => ({ queryLapsedDonorReport: (...a: unknown[]) => lapsedReport(...a) }));

import { runChatTool, safeName } from "../chatTools";
import { checkChatRateLimit, containsSensitiveNumber, isAiChatEnabled } from "../chat";

const auth = { userId: "u1", churchId: "church-A", role: "owner" } as never;
const row = {
  donorId: "d1",
  donorName: "John Smith",
  email: "john@example.com",
  phone: "5551234567",
  address: "1 Main St",
  periodGivingCents: 12500,
  lifetimeGivingCents: 50000,
  donationCount: 3,
  firstDonationDate: new Date("2025-01-02T12:00:00Z"),
  lastDonationDate: new Date("2026-03-04T12:00:00Z"),
};

beforeEach(() => {
  vi.clearAllMocks();
  donorCount.mockResolvedValue(4);
  donorReport.mockResolvedValue({ rows: [row], totalCount: 1, truncated: false });
  lapsedReport.mockResolvedValue({ rows: [row], totalCount: 1, truncated: false });
});

describe("chat tools", () => {
  it.each([
    ["find_donor", { name: "John", period: "this_year" }],
    ["lapsed_donors", { days: 90 }],
    ["giving_totals", { period: "this_month" }],
  ])("%s sends no email, phone or address to the model", async (tool, input) => {
    const out = JSON.stringify(await runChatTool(auth, tool, input));
    expect(out).toContain("John Smith");
    expect(out).not.toMatch(/example\.com|5551234567|Main St/);
  });

  it("runs under the session's auth and ignores any organization or user the model supplies", async () => {
    await runChatTool(auth, "find_donor", { name: "John", period: "all_time", churchId: "church-B", attributedUserId: "x" });
    expect(donorReport.mock.calls[0][0]).toBe(auth);
    expect(donorReport.mock.calls[0][1].filters).toEqual({ search: "John" });
  });

  it("adds up totals from the report", async () => {
    expect(await runChatTool(auth, "giving_totals", { period: "this_month" })).toMatchObject({ total: "$125.00", gifts: 3, donorsWhoGave: 1, donorsOnFile: 4 });
    expect(donorCount).toHaveBeenCalledWith({ where: { churchId: "church-A", archivedAt: null } });
  });

  it("rejects an unknown tool, period or empty name", async () => {
    await expect(runChatTool(auth, "delete_donor", {})).rejects.toThrow();
    await expect(runChatTool(auth, "giving_totals", { period: "toString" })).rejects.toThrow();
    await expect(runChatTool(auth, "find_donor", { name: " ", period: "all_time" })).rejects.toThrow();
    expect(donorReport).not.toHaveBeenCalled();
  });

  it("hides contact details stored in a name field", () => {
    expect(safeName("a@b.com")).toBe("Unnamed donor");
    expect(safeName("555-123-4567")).toBe("Unnamed donor");
    expect(safeName(" Ann Lee ")).toBe("Ann Lee");
  });
});

describe("chat guards", () => {
  it("is off unless switched on, and never on a live Finix environment", () => {
    expect(isAiChatEnabled({})).toBe(false);
    expect(isAiChatEnabled({ AI_CHAT_ENABLED: "true" })).toBe(true);
    expect(isAiChatEnabled({ AI_CHAT_ENABLED: "true", NEXT_PUBLIC_FINIX_ENV: "live" })).toBe(false);
    expect(isAiChatEnabled({ AI_CHAT_ENABLED: "true", FINIX_ENVIRONMENT: "live" })).toBe(false);
  });

  it("spots card, SSN and bank-style numbers but not years or amounts", () => {
    expect(containsSensitiveNumber("card 4111 1111 1111 1111")).toBe(true);
    expect(containsSensitiveNumber("ssn 123-45-6789")).toBe(true);
    expect(containsSensitiveNumber("routing 011000015")).toBe(true);
    expect(containsSensitiveNumber("who gave over $1,000 in 2025?")).toBe(false);
  });

  it("caps questions per user per hour", () => {
    for (let i = 0; i < 60; i++) expect(checkChatRateLimit("limit-user", 1000 + i)).toBe(true);
    expect(checkChatRateLimit("limit-user", 2000)).toBe(false);
    expect(checkChatRateLimit("limit-user", 2000 + 3_600_000)).toBe(true);
  });
});
