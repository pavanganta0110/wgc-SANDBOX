import { describe, it, expect, vi, beforeEach } from "vitest";

const { findMany, sendDonationReceipt } = vi.hoisted(() => ({ findMany: vi.fn(), sendDonationReceipt: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { donationReceipt: { findMany } } }));
vi.mock("@/lib/giving/generateReceipt", () => ({ sendDonationReceipt }));

import { retryFailedReceipts } from "@/lib/giving/retryFailedReceipts";

const run = (budgetMs = 5_000) => retryFailedReceipts(new Date("2026-12-05T12:00:00Z"), budgetMs, 0);
const rows = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ paymentId: `p${from + i}`, churchId: "c1" }));

describe("retryFailedReceipts", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    findMany.mockResolvedValue([]);
    sendDonationReceipt.mockResolvedValue({});
  });

  it("asks only for current, unsent, limit-refused receipts of succeeded payments", async () => {
    await run();
    const { where } = findMany.mock.calls[0][0];
    expect(where).toMatchObject({
      sentAt: null,
      supersededAt: null,
      version: { lt: 4 },
      createdAt: { gte: new Date("2026-11-28T12:00:00Z") },
      payment: { status: "SUCCEEDED", receiptStatus: "FAILED" },
    });
    expect(where.OR.map((o: { failureReason: { startsWith: string } }) => o.failureReason.startsWith)).toEqual(["rate_limit_exceeded", "daily_quota_exceeded", "monthly_quota_exceeded"]);
  });

  it("works through page after page", async () => {
    findMany.mockResolvedValueOnce(rows(100)).mockResolvedValueOnce(rows(7, 100));
    expect(await run()).toEqual({ checked: 107, sent: 107, failed: 0 });
    expect(sendDonationReceipt).toHaveBeenCalledWith("p106", "c1");
  });

  it("does not try the same payment twice in one run", async () => {
    findMany.mockResolvedValueOnce(rows(2));
    sendDonationReceipt.mockRejectedValue(new Error("Failed to send donation receipt"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await run()).toEqual({ checked: 2, sent: 0, failed: 2 });
    expect(findMany.mock.calls[1][0].where.paymentId).toEqual({ notIn: ["p0", "p1"] });
  });

  it("stops when the time budget is used", async () => {
    findMany.mockResolvedValue(rows(5));
    expect(await run(0)).toEqual({ checked: 0, sent: 0, failed: 0 });
  });
});
