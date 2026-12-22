/**
 * A fundraiser's donor screens count only the gifts credited to them: the donor shows up because of one gift,
 * and that donor's gift to someone else must not be added to any total.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { transfer, none } = vi.hoisted(() => {
  const transfer = (id: string, amountCents: number) => ({
    finixTransferId: id, finixPaymentInstrumentId: "IN1", paymentId: null, amountCents, state: "SUCCEEDED", createdAtFinix: new Date("2026-12-01T12:00:00Z"), createdVia: "API",
  });
  const none = () => ({ findMany: vi.fn().mockResolvedValue([]) });
  return { transfer, none };
});
const { paymentFindMany, externalFindMany, sql } = vi.hoisted(() => {
  const owner: Record<string, string> = { TR_MINE: "me", TR_OTHER: "someone-else" };
  return {
    paymentFindMany: vi.fn(async ({ where }: { where: { attributedUserId?: string } }) =>
      Object.entries(owner).filter(([, u]) => !where.attributedUserId || u === where.attributedUserId).map(([finixTransferId]) => ({ finixTransferId })),
    ),
    externalFindMany: vi.fn().mockResolvedValue([]),
    sql: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    donor: {
      findMany: vi.fn().mockResolvedValue([{ id: "D1", name: "Pat", createdAt: new Date("2026-01-01"), archivedAt: null }]),
      count: vi.fn().mockResolvedValue(1),
    },
    finixPaymentInstrumentSnapshot: { findMany: vi.fn().mockResolvedValue([{ finixPaymentInstrumentId: "IN1", donorId: "D1" }]) },
    finixTransfer: { findMany: vi.fn(async () => [transfer("TR_MINE", 10000), transfer("TR_OTHER", 2060)]) },
    payment: { findMany: (args: { where: { attributedUserId?: string } }) => paymentFindMany(args) },
    externalDonation: { findMany: (args: unknown) => externalFindMany(args) },
    finixRefundOrReversal: none(), bankReturn: none(), finixDispute: none(), finixSubscription: none(), invoice: none(), invoicePayment: none(), event: none(),
    $queryRaw: (...args: unknown[]) => sql(...args),
  },
}));

import { loadDonorsList } from "@/lib/donors/donorsList";
import { loadDonationTrend, loadTopDonors } from "@/lib/donors/donorAnalytics";
import { loadDonorPaymentMethodMix } from "@/lib/donors/donorBreakdowns";

const list = (attributedUserId?: string) => loadDonorsList("c1", { donorIdIn: ["D1"], attributedUserId }, { key: "createdAt", dir: "desc" }, 1, 25);
const sum = (rows: { grossDonatedCents: number }[]) => rows.reduce((s, r) => s + r.grossDonatedCents, 0);
const range = { gte: new Date("2026-11-01T00:00:00Z"), lte: new Date("2026-12-10T00:00:00Z") };

describe("donor totals for a fundraiser", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("counts only the credited gift in the list", async () => {
    const [row] = (await list("me")).rows;
    expect(row.aggregates.totalDonatedCents).toBe(10000);
    expect(row.aggregates.donationCount).toBe(1);
    expect(externalFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ createdByUserId: "me" }) }));
  });

  it("still counts every gift for the whole organization", async () => {
    const [row] = (await list()).rows;
    expect(row.aggregates.totalDonatedCents).toBe(12060);
    expect(row.aggregates.donationCount).toBe(2);
  });

  it("limits the trend, the top donors and the payment method mix the same way", async () => {
    expect(sum(await loadDonationTrend("c1", range, "weekly", ["D1"], "all", "me"))).toBe(10000);
    expect((await loadTopDonors("c1", undefined, "gross", 10, ["D1"], "me")).rows[0].metricValueCents).toBe(10000);
    expect((await loadDonorPaymentMethodMix(["IN1"], "c1", "me")).reduce((s, r) => s + r.amountCents, 0)).toBe(10000);
  });
});
