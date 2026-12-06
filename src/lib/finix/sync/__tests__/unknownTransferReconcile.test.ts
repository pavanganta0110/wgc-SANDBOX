import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma", () => {
  const prisma: Record<string, any> = {
    finixTransfer: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    payment: { findFirst: vi.fn(), updateMany: vi.fn() },
  };
  prisma.$transaction = (work: (tx: unknown) => unknown) => work(prisma);
  return { prisma };
});
// Only a read is available: any attempt to create a charge or reversal from reconciliation would throw.
vi.mock("@/lib/finix/client", () => ({ finixClient: { getTransfer: vi.fn() } }));
vi.mock("@/lib/finix/sync/syncFees", () => ({ syncFeesForTransfer: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/eventRegistration/paymentOutcome", () => ({ syncEventRegistrationWithPayment: vi.fn() }));
vi.mock("@/lib/giving/generateReceipt", () => ({ sendDonationReceipt: vi.fn() }));

import { prisma } from "@/lib/prisma";
import { finixClient } from "@/lib/finix/client";
import { reconcilePendingPayments } from "@/lib/finix/sync/paymentReconciliation";

describe("reconciling an UNKNOWN transfer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.payment.updateMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(prisma.finixTransfer.findMany).mockResolvedValue([{ finixTransferId: "TR1" }] as never);
    vi.mocked(prisma.finixTransfer.findUnique).mockResolvedValue({ finixTransferId: "TR1", state: "UNKNOWN", churchId: "c1" } as never);
    vi.mocked(prisma.payment.findFirst).mockResolvedValue({ id: "p1", churchId: "c1", status: "UNKNOWN" } as never);
  });

  it("picks UNKNOWN transfers up along with PENDING ones", async () => {
    vi.mocked(finixClient.getTransfer).mockResolvedValue({ state: "UNKNOWN" } as never);
    await reconcilePendingPayments("c1");
    const query = vi.mocked(prisma.finixTransfer.findMany).mock.calls[0][0] as any;
    expect(query.where.state).toEqual({ in: ["PENDING", "UNKNOWN"] });
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
  });

  it.each(["SUCCEEDED", "FAILED"])("moves the payment to %s once Finix says so, by reading only", async (state) => {
    vi.mocked(finixClient.getTransfer).mockResolvedValue({ state } as never);
    await expect(reconcilePendingPayments("c1")).resolves.toMatchObject({ changed: 1 });
    expect(prisma.payment.updateMany).toHaveBeenCalledWith({ where: { finixTransferId: "TR1", status: "UNKNOWN" }, data: { status: state } });
  });
});
