import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  invoice: { findUnique: vi.fn() },
  invoiceReminder: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { sendDueInvoiceReminders } from "../invoiceReminders";

describe("sendDueInvoiceReminders", () => {
  beforeEach(() => vi.resetAllMocks());

  it("leaves a reminder another run has claimed", async () => {
    db.invoiceReminder.findMany.mockResolvedValueOnce([{ id: "rem1", invoiceId: "i1", churchId: "c1", reminderType: "ON_DUE" }]).mockResolvedValue([]);
    db.invoice.findUnique.mockResolvedValue({ id: "i1", churchId: "c1", status: "SENT", balanceCents: 5000 });
    db.invoiceReminder.updateMany.mockResolvedValue({ count: 0 });
    expect(await sendDueInvoiceReminders()).toMatchObject({ processed: 1, sent: 0, failed: 0 });
    expect(db.invoiceReminder.update).not.toHaveBeenCalled();
  });
});
