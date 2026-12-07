import { describe, it, expect, vi, beforeEach } from "vitest";

const db = {
  event: { findMany: vi.fn(), findFirst: vi.fn() },
  eventRegistration: { findFirst: vi.fn() },
  payment: { findMany: vi.fn() },
};
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { getEventFee, withoutEventFees, notEventFeeWhere } = await import("@/lib/eventRegistration/eventFees");

const payment = { id: "pay1", churchId: "c1", givingLinkId: "gl1", recordedContributionAmountCents: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  db.event.findFirst.mockResolvedValue({ name: "Retreat" });
  db.event.findMany.mockResolvedValue([{ givingLinkId: "gl1" }]);
  db.eventRegistration.findFirst.mockResolvedValue({ balancePaymentId: null, balanceCents: 15000 });
});

describe("event registration fees", () => {
  it("is a fee when an event payment has no contribution, and says which installment", async () => {
    expect(await getEventFee(payment)).toEqual({ eventName: "Retreat", installment: "DEPOSIT" });
    db.eventRegistration.findFirst.mockResolvedValue({ balancePaymentId: "pay1", balanceCents: 15000 });
    expect((await getEventFee(payment))?.installment).toBe("BALANCE");
  });

  it("stays a gift with a contribution, an unknown contribution, or no event", async () => {
    expect(await getEventFee({ ...payment, recordedContributionAmountCents: 2500 })).toBeNull();
    expect(await getEventFee({ ...payment, recordedContributionAmountCents: null })).toBeNull();
    expect(await getEventFee({ ...payment, givingLinkId: null })).toBeNull();
    db.event.findFirst.mockResolvedValue(null);
    expect(await getEventFee(payment)).toBeNull();
  });

  it("drops only the fee transfers", async () => {
    db.payment.findMany.mockResolvedValue([{ finixTransferId: "TRfee" }]);
    expect(await withoutEventFees("c1", [{ finixTransferId: "TRfee" }, { finixTransferId: "TRgift" }])).toEqual([{ finixTransferId: "TRgift" }]);
    expect(db.payment.findMany.mock.calls[0][0].where).toMatchObject({ churchId: "c1", recordedContributionAmountCents: 0 });
  });

  it("changes nothing for an organization with no events", async () => {
    db.event.findMany.mockResolvedValue([]);
    expect(await notEventFeeWhere(["c1"])).toEqual({});
    expect(await withoutEventFees("c1", [{ finixTransferId: "TR1" }])).toHaveLength(1);
    expect(db.payment.findMany).not.toHaveBeenCalled();
  });
});
