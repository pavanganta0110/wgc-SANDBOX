import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  sendWgcEmail: vi.fn(),
  prisma: {
    payment: { findFirst: vi.fn(), update: vi.fn() },
    church: { findUnique: vi.fn() },
    givingLink: { findFirst: vi.fn() },
    donationReceipt: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
  },
}));
vi.mock("@/lib/email", () => ({ sendWgcEmail: h.sendWgcEmail }));
vi.mock("@/lib/prisma", () => ({ prisma: h.prisma }));
vi.mock("@react-pdf/renderer", () => ({ renderToBuffer: vi.fn().mockResolvedValue(Buffer.from("pdf")) }));
vi.mock("@/lib/giving/pdf/DonationReceiptPdf", () => ({ DonationReceiptPdf: vi.fn() }));
vi.mock("@/lib/dashboardAudit", () => ({ logDashboardAction: vi.fn() }));
vi.mock("@/lib/settings/notificationDispatch", () => ({ notifyEvent: vi.fn() }));
vi.mock("@/lib/pdf/pdfImage", () => ({ loadPdfImage: vi.fn().mockResolvedValue(null) }));

import { sendDonationReceipt, notifyMerchantOfNewDonation } from "../generateReceipt";
import { notifyEvent } from "@/lib/settings/notificationDispatch";

const church = {
  id: "c1",
  name: "Collegiate Impact Incorporated",
  publicDisplayName: "Collegiate Impact",
  statementSenderName: null,
  logoUrl: null,
  receiptNumberPrefix: "CI",
};

function setup(linkReceipt: unknown) {
  h.prisma.payment.findFirst.mockResolvedValue({
    id: "p1", churchId: "c1", donorId: "d1", givingLinkId: "l1", amountCents: 5000, donationAmountCents: 5000,
    createdAt: new Date("2026-11-20T18:00:00Z"), status: "SUCCEEDED", receiptNumber: null, finixPaymentInstrumentId: null,
  });
  h.prisma.church.findUnique.mockResolvedValue(church);
  h.prisma.givingLink.findFirst.mockResolvedValue({ receiptSettingsJson: linkReceipt });
  h.prisma.donationReceipt.findFirst.mockResolvedValue(null);
  h.sendWgcEmail.mockResolvedValue({ success: true });
  // buildDonationReceiptPdfProps reads donor + instrument through prisma too
  (h.prisma as any).donor = { findUnique: vi.fn().mockResolvedValue({ name: "Karen Hagans", email: "karen@example.com" }) };
  (h.prisma as any).finixPaymentInstrumentSnapshot = { findUnique: vi.fn().mockResolvedValue(null) };
}

beforeEach(() => vi.clearAllMocks());

describe("an event registration fee is not treated as a gift", () => {
  beforeEach(() => {
    setup({ subject: "Your gift to [Organization Name]", customMessage: "Thanks for your generous gift." });
    h.prisma.payment.findFirst.mockResolvedValue({
      id: "p1", churchId: "c1", donorId: "d1", givingLinkId: "l1", amountCents: 5150, donationAmountCents: 5000,
      createdAt: new Date("2026-12-07T18:00:00Z"), status: "SUCCEEDED", receiptNumber: null, finixPaymentInstrumentId: null,
      goodsServicesProvided: true, goodsServicesDescription: "Event registration: Retreat (deposit)",
      goodsServicesFairMarketValueCents: 5000, recordedContributionAmountCents: 0,
    });
    (h.prisma as any).event = { findFirst: vi.fn().mockResolvedValue({ name: "Retreat" }) };
    (h.prisma as any).eventRegistration = { findFirst: vi.fn().mockResolvedValue({ balancePaymentId: null, balanceCents: 15000 }) };
  });

  it("sends a payment receipt with no gift wording", async () => {
    await sendDonationReceipt("p1", "c1");
    const arg = h.sendWgcEmail.mock.calls[0][0];
    expect(arg.subject).toBe("Payment receipt for Retreat");
    expect(arg.title).toBe("Payment Receipt");
    expect(arg.bodyHtml).toContain("registration deposit of <strong>$50.00</strong>");
    expect(arg.bodyHtml).toContain("not a charitable gift");
    expect(arg.bodyHtml).not.toMatch(/your gift|generous|Contribution Amount/i);
  });

  it("tells the organization about a registration payment, not a donation", async () => {
    await notifyMerchantOfNewDonation("p1", "c1");
    const arg = vi.mocked(notifyEvent).mock.calls[0][0];
    expect(arg.subject).toBe("New registration payment: $50.00");
    expect(arg.bodyHtml).toContain("for <strong>Retreat</strong>");
    expect(arg.bodyHtml).not.toMatch(/gave|donor/i);
  });
});
