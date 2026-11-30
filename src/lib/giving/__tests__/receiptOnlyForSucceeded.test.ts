import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  sendWgcEmail: vi.fn(),
  prisma: {
    payment: { findFirst: vi.fn(), update: vi.fn() },
    church: { findUnique: vi.fn() },
    givingLink: { findFirst: vi.fn() },
    donationReceipt: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
    donor: { findUnique: vi.fn() },
    finixPaymentInstrumentSnapshot: { findUnique: vi.fn() },
  },
}));
vi.mock("@/lib/email", () => ({ sendWgcEmail: h.sendWgcEmail }));
vi.mock("@/lib/prisma", () => ({ prisma: h.prisma }));
vi.mock("@react-pdf/renderer", () => ({ renderToBuffer: vi.fn().mockResolvedValue(Buffer.from("pdf")) }));
vi.mock("@/lib/giving/pdf/DonationReceiptPdf", () => ({ DonationReceiptPdf: vi.fn() }));
vi.mock("@/lib/dashboardAudit", () => ({ logDashboardAction: vi.fn() }));
vi.mock("@/lib/settings/notificationDispatch", () => ({ notifyEvent: vi.fn() }));
vi.mock("@/lib/pdf/pdfImage", () => ({ loadPdfImage: vi.fn().mockResolvedValue(null) }));

import { sendDonationReceipt } from "../generateReceipt";
import { sendReceiptEmail } from "../sendReceiptEmail";

function setup(status: string) {
  h.prisma.payment.findFirst.mockResolvedValue({
    id: "p1", churchId: "c1", donorId: "d1", givingLinkId: null, amountCents: 5000, donationAmountCents: 5000,
    createdAt: new Date("2026-11-20T18:00:00Z"), status, receiptNumber: null, finixPaymentInstrumentId: null,
  });
  h.prisma.church.findUnique.mockResolvedValue({ id: "c1", name: "Org", publicDisplayName: null, statementSenderName: null, logoUrl: null, receiptNumberPrefix: "R", slug: "org" });
  h.prisma.givingLink.findFirst.mockResolvedValue(null);
  h.prisma.donationReceipt.findFirst.mockResolvedValue(null);
  h.prisma.donor.findUnique.mockResolvedValue({ name: "Karen", email: "karen@example.com" });
  h.prisma.finixPaymentInstrumentSnapshot.findUnique.mockResolvedValue(null);
  h.sendWgcEmail.mockResolvedValue({ success: true });
}

beforeEach(() => vi.clearAllMocks());

describe("a donor receipt is only sent for money that arrived", () => {
  it.each(["PENDING", "FAILED", "CANCELED", ""])("refuses a %s payment and sends nothing", async (status) => {
    setup(status);
    await expect(sendDonationReceipt("p1", "c1")).rejects.toThrow(/succeeded/i);
    expect(h.sendWgcEmail).not.toHaveBeenCalled();
  });

  it("sends for a succeeded payment", async () => {
    setup("SUCCEEDED");
    await sendDonationReceipt("p1", "c1");
    expect(h.sendWgcEmail).toHaveBeenCalledTimes(1);
  });
});

describe("the recurring sign-up email is a confirmation, not a tax receipt", () => {
  it("says the gift is set up and that a receipt follows each charge", async () => {
    h.prisma.church.findUnique.mockResolvedValue({ slug: "org" });
    h.sendWgcEmail.mockResolvedValue({ success: true });
    await sendReceiptEmail("a@b.test", "Ada", "Org", 2500, true, "MONTHLY", "c1", "d1");
    const arg = h.sendWgcEmail.mock.calls[0][0];
    expect(arg.subject).toBe("Your recurring gift to Org is set up");
    expect(arg.badgeText).toBe("Confirmation");
    expect(arg.bodyHtml).toContain("not a tax receipt");
    expect(arg.bodyHtml).not.toContain("Keep it for your tax records");
  });
});
