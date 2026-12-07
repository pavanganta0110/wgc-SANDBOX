import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockPrisma, sendEmail } = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  mockPrisma: {
    payment: { findFirst: vi.fn() },
    church: { findUnique: vi.fn() },
    donationReceipt: { findFirst: vi.fn(), create: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/email", () => ({ sendWgcEmail: sendEmail }));

import { sendDonationReceipt, renderDonationReceiptPdfForPayment } from "@/lib/giving/generateReceipt";
import { canIssueReceipt, NO_RECEIPT_MESSAGE } from "@/lib/giving/receiptEligibility";

beforeEach(() => vi.clearAllMocks());

describe("no receipt unless the payment succeeded", () => {
  it.each(["FAILED", "failed", "CANCELED", "RETURNED", "PENDING"])("refuses to send or print for %s", async (status) => {
    mockPrisma.payment.findFirst.mockResolvedValue({ id: "p1", churchId: "c1", status });
    await expect(sendDonationReceipt("p1", "c1")).rejects.toThrow();
    await expect(renderDonationReceiptPdfForPayment("p1", "c1")).rejects.toThrow(NO_RECEIPT_MESSAGE);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(mockPrisma.donationReceipt.create).not.toHaveBeenCalled();
  });

  it.each(["SUCCEEDED", "succeeded", "PARTIALLY_REFUNDED"])("still allows %s", (status) => {
    expect(canIssueReceipt(status)).toBe(true);
  });
});
