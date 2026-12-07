import { describe, it, expect, vi, beforeEach } from "vitest";
import { writeFileSync } from "node:fs";

const { db, sendEmail } = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  db: {
    payment: { findFirst: vi.fn() },
    orgEmailLog: { findFirst: vi.fn() },
    church: { findUnique: vi.fn() },
    donor: { findFirst: vi.fn() },
    givingLink: { findFirst: vi.fn() },
    finixPaymentInstrumentSnapshot: { findUnique: vi.fn() },
    finixTransfer: { findUnique: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/email", () => ({ sendWgcEmail: sendEmail }));

import { sendPaymentFailedEmail } from "@/lib/giving/sendPaymentFailedEmail";

const payment = {
  id: "p1", status: "FAILED", donorId: "d1", givingLinkId: "g1", finixPaymentInstrumentId: "PI1", finixTransferId: "TR1",
  finixSubscriptionId: null, amountCents: 15450, donationAmountCents: 15000, fundName: "General", paymentMethodType: "PAYMENT_CARD",
  createdAt: new Date("2026-12-06T21:23:00Z"), failureCode: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  sendEmail.mockResolvedValue({ success: true });
  db.payment.findFirst.mockResolvedValue(payment);
  db.orgEmailLog.findFirst.mockResolvedValue(null);
  db.church.findUnique.mockResolvedValue({ id: "c1", name: "Example Org", supportEmail: "help@example.org", paymentMode: false });
  db.donor.findFirst.mockResolvedValue({ id: "d1", name: "Jane <b>Donor</b>", email: "jane@example.com" });
  db.givingLink.findFirst.mockResolvedValue({ id: "g1", publicSlug: "give-now", status: "ACTIVE", publicTitle: "Annual Fund" });
  db.finixPaymentInstrumentSnapshot.findUnique.mockResolvedValue({ cardLast4: "1103" });
  db.finixTransfer.findUnique.mockResolvedValue({ failureCode: "INVALID_ACCOUNT_NUMBER" });
});

describe("sendPaymentFailedEmail", () => {
  it("emails the donor the failure details and a retry link to the same giving page", async () => {
    expect(await sendPaymentFailedEmail("p1", "c1")).toBe(true);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toBe("jane@example.com");
    expect(mail.subject).toBe("Your gift to Example Org could not be completed");
    for (const text of ["Failed", "$154.50", "Annual Fund", "1103", "not accepted", "/g/give-now?amount=15000&retry=p1", "This is not a receipt"]) {
      expect(mail.bodyHtml).toContain(text);
    }
    expect(mail.bodyHtml).not.toContain("<b>Donor</b>");
    expect(mail.attachments).toBeUndefined();
    if (process.env.PREVIEW_OUT) writeFileSync(process.env.PREVIEW_OUT, mail.bodyHtml);
  });

  it.each([
    ["already sent", () => db.orgEmailLog.findFirst.mockResolvedValue({ id: "log" })],
    ["succeeded payment", () => db.payment.findFirst.mockResolvedValue({ ...payment, status: "SUCCEEDED" })],
    ["recurring charge", () => db.payment.findFirst.mockResolvedValue({ ...payment, finixSubscriptionId: "SUB1" })],
    ["donor without email", () => db.donor.findFirst.mockResolvedValue({ id: "d1", name: "Jane", email: null })],
  ])("sends nothing for %s", async (_name, arrange) => {
    arrange();
    expect(await sendPaymentFailedEmail("p1", "c1")).toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    db.payment.findFirst.mockRejectedValue(new Error("db down"));
    await expect(sendPaymentFailedEmail("p1", "c1")).resolves.toBe(false);
  });
});
