import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({ count: vi.fn(), findMany: vi.fn(), create: vi.fn(), lock: vi.fn() }));
vi.mock("@/lib/prisma", () => {
  const tx = { $executeRaw: db.lock, dashboardAuditLog: { count: db.count, findMany: db.findMany, create: db.create } };
  return { prisma: { $transaction: (run: (t: typeof tx) => unknown) => run(tx) } };
});

import { costOf, monthlyLimitDollars, reserveQuestion } from "../usageLimit";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";

const auth = { churchId: "church_1", userId: "user_1", email: "a@b.test", rawRole: "OWNER" } as unknown as MerchantAuthContext;
const req = new Request("https://example.test");
const now = new Date("2026-12-08T12:00:00Z");
// 1,000,000 written tokens on Sonnet is $10.
const spent = (dollars: number) => [{ metadata: { model: "sonnet", inputTokens: 0, outputTokens: dollars * 100_000 } }];

beforeEach(() => {
  vi.clearAllMocks();
  db.count.mockResolvedValue(0);
  db.findMany.mockResolvedValue([]);
  db.create.mockResolvedValue({ id: "row_1" });
});

describe("AI usage limit", () => {
  it("locks the organization, then records the question before it is answered", async () => {
    expect(await reserveQuestion(auth, "haiku", req, now)).toEqual({ ok: true, id: "row_1", notice: undefined });
    expect(db.lock.mock.invocationCallOrder[0]).toBeLessThan(db.findMany.mock.invocationCallOrder[0]);
    expect(db.create.mock.calls[0][0].data).toMatchObject({ churchId: "church_1", action: "AI_CHAT_ASKED", metadata: { model: "haiku", pending: true } });
    expect(db.findMany.mock.calls[0][0].where).toEqual({ churchId: "church_1", action: "AI_CHAT_ASKED", createdAt: { gte: new Date("2026-12-01T00:00:00Z") } });
  });

  it("refuses once the month's allowance is used, without recording anything", async () => {
    db.findMany.mockResolvedValue(spent(5));
    const result = await reserveQuestion(auth, "haiku", req, now);
    expect(result).toMatchObject({ ok: false });
    expect(result.ok ? "" : result.error).toContain("January 1");
    expect(db.create).not.toHaveBeenCalled();
  });

  it("warns from 80%", async () => {
    db.findMany.mockResolvedValue(spent(4.5));
    const result = await reserveQuestion(auth, "haiku", req, now);
    expect(result.ok && result.notice).toContain("90%");
  });

  it("refuses a user's 61st question in an hour", async () => {
    db.count.mockResolvedValue(60);
    expect(await reserveQuestion(auth, "haiku", req, now)).toEqual({ ok: false, error: "Too many questions this hour. Try again later." });
    expect(db.create).not.toHaveBeenCalled();
  });

  it("counts a question still being answered at an assumed cost", () => {
    expect(costOf({ model: "sonnet", pending: true })).toBe(0.04);
    expect(costOf({ model: "haiku", inputTokens: 10_000, outputTokens: 1000 })).toBeCloseTo(0.0015);
  });

  it("takes the limit from the setting, ignoring nonsense", () => {
    expect(monthlyLimitDollars({ AI_CHAT_MONTHLY_ORG_LIMIT_USD: "12" })).toBe(12);
    expect(monthlyLimitDollars({ AI_CHAT_MONTHLY_ORG_LIMIT_USD: "-1" })).toBe(5);
    expect(monthlyLimitDollars({})).toBe(5);
  });
});
