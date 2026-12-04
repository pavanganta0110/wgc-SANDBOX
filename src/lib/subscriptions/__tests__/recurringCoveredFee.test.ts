import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Prisma } from "@prisma/client";

const createCustomFee = vi.fn();
vi.mock("@/lib/finix/client", () => ({ finixClient: { createCustomFee: (...a: unknown[]) => createCustomFee(...a) } }));

const mockPrisma = vi.hoisted(() => ({
  payment: { findFirst: vi.fn() },
  finixFee: { findMany: vi.fn() },
  recurringCoveredFee: { create: vi.fn(), update: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

import { collectRecurringCoveredFee, recurringCoveredFeeCents } from "../recurringCoveredFee";

const payment = {
  id: "pay-1", churchId: "church-1", finixSubscriptionId: "subscription_1", donorCoversFee: true, status: "SUCCEEDED",
  paymentMethodType: "PAYMENT_CARD", amountCents: 10300, donationAmountCents: 10000, createdAt: new Date("2026-12-10T00:00:00Z"),
};

describe("recurringCoveredFeeCents", () => {
  it("takes the 28 cents left after the subscription rate", () => {
    expect(recurringCoveredFeeCents({ chargedCents: 10300, donationCents: 10000, billedSubscriptionFeeCents: 272.2 })).toBe(28);
  });
  it("takes no more than that when Finix has billed less or not posted its fees yet", () => {
    for (const billed of [0, 25, 10]) {
      expect(recurringCoveredFeeCents({ chargedCents: 10300, donationCents: 10000, billedSubscriptionFeeCents: billed })).toBe(28);
    }
  });
  it("takes less when Finix billed more", () => {
    expect(recurringCoveredFeeCents({ chargedCents: 10300, donationCents: 10000, billedSubscriptionFeeCents: 290 })).toBe(10);
    expect(recurringCoveredFeeCents({ chargedCents: 10300, donationCents: 10000, billedSubscriptionFeeCents: 400 })).toBe(0);
  });
  it("takes nothing from a small gift the rate already uses up", () => {
    expect(recurringCoveredFeeCents({ chargedCents: 515, donationCents: 500, billedSubscriptionFeeCents: 0 })).toBe(0);
  });
  it("takes nothing when the charge and the stored donation do not belong together", () => {
    // e.g. the amount was changed on Finix and the donation amount is stale
    expect(recurringCoveredFeeCents({ chargedCents: 51500, donationCents: 10000, billedSubscriptionFeeCents: 0 })).toBe(0);
    expect(recurringCoveredFeeCents({ chargedCents: 10000, donationCents: 10000, billedSubscriptionFeeCents: 0 })).toBe(0);
  });
});

describe("collectRecurringCoveredFee", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("FINIX_RECURRING_COVERED_FEE_SINCE", "2026-12-04T00:00:00Z");
    mockPrisma.payment.findFirst.mockResolvedValue(payment);
    mockPrisma.finixFee.findMany.mockResolvedValue([{ amountCents: 247.2 }, { amountCents: 25 }]);
    mockPrisma.recurringCoveredFee.create.mockResolvedValue({});
    createCustomFee.mockResolvedValue({ id: "FE1" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("claims the charge, then creates the fee", async () => {
    await collectRecurringCoveredFee("TR1", "MU1");
    expect(mockPrisma.recurringCoveredFee.create.mock.invocationCallOrder[0]).toBeLessThan(createCustomFee.mock.invocationCallOrder[0]);
    expect(createCustomFee).toHaveBeenCalledWith(expect.objectContaining({ merchant: "MU1", amountCents: 28 }));
    expect(mockPrisma.recurringCoveredFee.update).toHaveBeenCalledWith({ where: { finixTransferId: "TR1" }, data: { status: "CREATED", finixFeeId: "FE1" } });
  });

  it("sends nothing for a charge already claimed", async () => {
    mockPrisma.recurringCoveredFee.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "5" }));
    await collectRecurringCoveredFee("TR1", "MU1");
    expect(createCustomFee).not.toHaveBeenCalled();
  });

  it("marks an unclear attempt for review instead of retrying", async () => {
    createCustomFee.mockRejectedValue(new Error("Finix Error: request timed out"));
    await collectRecurringCoveredFee("TR1", "MU1");
    expect(createCustomFee).toHaveBeenCalledTimes(1);
    expect(mockPrisma.recurringCoveredFee.update.mock.calls[0][0].data.status).toBe("NEEDS_REVIEW");
  });

  it("is off without a start date", async () => {
    vi.stubEnv("FINIX_RECURRING_COVERED_FEE_SINCE", "");
    await collectRecurringCoveredFee("TR1", "MU1");
    expect(mockPrisma.payment.findFirst).not.toHaveBeenCalled();
    expect(createCustomFee).not.toHaveBeenCalled();
  });

  it.each([
    ["the organization pays the fee", { donorCoversFee: false }],
    ["the charge has not succeeded", { status: "PENDING" }],
    ["it is a bank gift", { paymentMethodType: "BANK_ACCOUNT" }],
    ["it is a one-time gift", { finixSubscriptionId: null }],
    ["the charge is older than the start date", { createdAt: new Date("2026-12-01T00:00:00Z") }],
  ])("sends nothing when %s", async (_name, change) => {
    mockPrisma.payment.findFirst.mockResolvedValue({ ...payment, ...change });
    await collectRecurringCoveredFee("TR1", "MU1");
    expect(createCustomFee).not.toHaveBeenCalled();
  });
});
