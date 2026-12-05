import { describe, it, expect, vi, beforeEach } from "vitest";

const { findPayments, findReceipt, sendDonationReceipt } = vi.hoisted(() => ({ findPayments: vi.fn(), findReceipt: vi.fn(), sendDonationReceipt: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { payment: { findMany: findPayments }, donationReceipt: { findFirst: findReceipt } } }));
vi.mock("@/lib/giving/generateReceipt", () => ({ sendDonationReceipt }));

import { retryFailedReceipts } from "@/lib/giving/retryFailedReceipts";

const run = () => retryFailedReceipts(new Date("2026-12-05T12:00:00Z"), 45_000, 0);

describe("retryFailedReceipts", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    findPayments.mockResolvedValue([{ id: "p1", churchId: "c1" }]);
    sendDonationReceipt.mockResolvedValue({});
  });

  it("only looks at recent succeeded payments whose receipt failed", async () => {
    findReceipt.mockResolvedValue(null);
    await run();
    expect(findPayments.mock.calls[0][0].where).toEqual({ status: "SUCCEEDED", receiptStatus: "FAILED", createdAt: { gte: new Date("2026-12-02T12:00:00Z") } });
  });

  it("sends again a receipt refused for the rate limit", async () => {
    findReceipt.mockResolvedValue({ version: 1, sentAt: null, failureReason: "rate_limit_exceeded: Too many requests" });
    expect(await run()).toEqual({ checked: 1, sent: 1, failed: 0 });
    expect(sendDonationReceipt).toHaveBeenCalledWith("p1", "c1");
  });

  it.each([
    ["another failure", { version: 1, sentAt: null, failureReason: "validation_error: bad address" }],
    ["an unknown old failure", { version: 1, sentAt: null, failureReason: "[object Object]" }],
    ["a receipt that was sent", { version: 2, sentAt: new Date(), failureReason: null }],
    ["a fourth attempt", { version: 4, sentAt: null, failureReason: "rate_limit_exceeded: x" }],
  ])("leaves %s alone", async (_label, receipt) => {
    findReceipt.mockResolvedValue(receipt);
    expect(await run()).toEqual({ checked: 0, sent: 0, failed: 0 });
    expect(sendDonationReceipt).not.toHaveBeenCalled();
  });

  it("counts a send that fails again", async () => {
    findReceipt.mockResolvedValue({ version: 1, sentAt: null, failureReason: "daily_quota_exceeded: x" });
    sendDonationReceipt.mockRejectedValue(new Error("Failed to send donation receipt"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await run()).toEqual({ checked: 1, sent: 0, failed: 1 });
  });
});
