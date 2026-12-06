import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Prisma } from "@prisma/client";

const createCustomFee = vi.fn();
vi.mock("@/lib/finix/client", () => ({ finixClient: { createCustomFee: (...a: unknown[]) => createCustomFee(...a) } }));
vi.mock("@/lib/finix/sync/syncFees", () => ({ syncFeesForTransfer: vi.fn() }));

const mockPrisma = vi.hoisted(() => ({
  payment: { findMany: vi.fn() },
  finixTransfer: { findUnique: vi.fn() },
  finixRefundOrReversal: { findFirst: vi.fn() },
  finixDispute: { findFirst: vi.fn() },
  finixFee: { findMany: vi.fn() },
  recurringCoveredFee: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

import { collectDueRecurringCoveredFees, recurringCoveredFeeCents } from "../recurringCoveredFee";

const fee = (chargedCents: number, donationCents: number, billedSubscriptionFeeCents: number) =>
  recurringCoveredFeeCents({ chargedCents, donationCents, billedSubscriptionFeeCents });

describe("recurringCoveredFeeCents", () => {
  it("takes what the donor added minus what Finix billed", () => {
    expect(fee(10300, 10000, 10.3)).toBe(290); // the old live rate
    expect(fee(10300, 10000, 272.2)).toBe(28); // the 2.4% + 25c rate
    expect(fee(10272, 10000, 10.27)).toBe(262); // a gift set up at an earlier price
    expect(fee(1051, 1000, 1.05)).toBe(50); // a small gift
  });
  it("takes nothing until Finix has billed its own fee", () => {
    expect(fee(10300, 10000, 0)).toBe(0);
  });
  it("takes nothing when Finix already took as much as the donor added, or more", () => {
    expect(fee(10300, 10000, 300)).toBe(0);
    expect(fee(10300, 10000, 400)).toBe(0);
  });
  it("takes nothing when the charge and the stored donation do not belong together", () => {
    expect(fee(51500, 10000, 51.5)).toBe(0);
    expect(fee(10000, 10000, 10)).toBe(0);
  });
});

const payment = { id: "pay-1", churchId: "church-1", finixTransferId: "TR1", amountCents: 10300, donationAmountCents: 10000 };
const NOW = new Date("2026-12-12T18:30:00Z");

describe("collectDueRecurringCoveredFees", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("FINIX_RECURRING_COVERED_FEE_SINCE", "2026-12-04T01:48:00Z");
    mockPrisma.payment.findMany.mockResolvedValue([payment]);
    mockPrisma.recurringCoveredFee.findMany.mockResolvedValue([]);
    mockPrisma.recurringCoveredFee.create.mockResolvedValue({});
    mockPrisma.finixRefundOrReversal.findFirst.mockResolvedValue(null);
    mockPrisma.finixDispute.findFirst.mockResolvedValue(null);
    mockPrisma.finixTransfer.findUnique.mockResolvedValue({ finixMerchantId: "MU1" });
    mockPrisma.finixFee.findMany.mockResolvedValue([{ amountCents: 10.3 }]);
    createCustomFee.mockResolvedValue({ id: "FE1" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("claims the charge, then debits the difference", async () => {
    const counts = await collectDueRecurringCoveredFees(NOW);
    expect(counts.collected).toBe(1);
    expect(mockPrisma.recurringCoveredFee.create.mock.invocationCallOrder[0]).toBeLessThan(createCustomFee.mock.invocationCallOrder[0]);
    expect(createCustomFee).toHaveBeenCalledWith(expect.objectContaining({ merchant: "MU1", amountCents: 290 }));
  });

  it("only looks at succeeded, donor-covered monthly card and bank charges at least a day old and after the start date", async () => {
    await collectDueRecurringCoveredFees(NOW);
    const { where } = mockPrisma.payment.findMany.mock.calls[0][0];
    expect(where).toMatchObject({ status: "SUCCEEDED", donorCoversFee: true, paymentMethodType: { in: ["PAYMENT_CARD", "BANK_ACCOUNT"] }, finixSubscriptionId: { not: null } });
    expect(where.createdAt).toEqual({ gte: new Date("2026-12-04T01:48:00Z"), lte: new Date("2026-12-11T18:30:00Z") });
  });

  it("waits when Finix has not posted its fee", async () => {
    mockPrisma.finixFee.findMany.mockResolvedValue([]);
    expect((await collectDueRecurringCoveredFees(NOW)).waiting_for_finix_fee).toBe(1);
    expect(mockPrisma.recurringCoveredFee.create).not.toHaveBeenCalled();
    expect(createCustomFee).not.toHaveBeenCalled();
  });

  it.each(["finixRefundOrReversal", "finixDispute"] as const)("takes nothing when the gift has a %s", async (model) => {
    mockPrisma[model].findFirst.mockResolvedValue({ id: "x" });
    await collectDueRecurringCoveredFees(NOW);
    expect(createCustomFee).not.toHaveBeenCalled();
  });

  it("sends nothing for a charge already claimed", async () => {
    mockPrisma.recurringCoveredFee.findMany.mockResolvedValue([{ finixTransferId: "TR1" }]);
    await collectDueRecurringCoveredFees(NOW);
    mockPrisma.recurringCoveredFee.findMany.mockResolvedValue([]);
    mockPrisma.recurringCoveredFee.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "5" }));
    await collectDueRecurringCoveredFees(NOW);
    expect(createCustomFee).not.toHaveBeenCalled();
  });

  it("marks an unclear attempt for review instead of retrying", async () => {
    createCustomFee.mockRejectedValue(new Error("Finix Error: request timed out"));
    expect((await collectDueRecurringCoveredFees(NOW)).needs_review).toBe(1);
    expect(createCustomFee).toHaveBeenCalledTimes(1);
  });

  it("looks past a first page of charges already handled", async () => {
    const old = Array.from({ length: 500 }, (_, i) => ({ ...payment, id: `old-${i}`, finixTransferId: `TRold${i}` }));
    mockPrisma.payment.findMany.mockResolvedValueOnce(old).mockResolvedValueOnce([payment]);
    mockPrisma.recurringCoveredFee.findMany.mockResolvedValueOnce(old.map((p) => ({ finixTransferId: p.finixTransferId }))).mockResolvedValueOnce([]);
    const counts = await collectDueRecurringCoveredFees(NOW);
    expect(counts).toMatchObject({ checked: 1, collected: 1 });
    expect(mockPrisma.payment.findMany.mock.calls[1][0]).toMatchObject({ cursor: { id: "old-499" }, skip: 1 });
  });

  it("is off without a start date", async () => {
    vi.stubEnv("FINIX_RECURRING_COVERED_FEE_SINCE", "");
    await collectDueRecurringCoveredFees(NOW);
    expect(mockPrisma.payment.findMany).not.toHaveBeenCalled();
  });
});
