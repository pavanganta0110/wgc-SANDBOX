import { describe, it, expect, vi } from "vitest";
import { resolveTransactionExportRows } from "@/lib/exports/transactionExport";
import { assertExportComplete, ExportTooLargeError } from "@/lib/exports/exportLimits";

const total = 12_345;
const payments = Array.from({ length: total }, (_, i) => ({ id: `p${String(i).padStart(6, "0")}`, churchId: "c1", amountCents: 100, status: "SUCCEEDED", createdAt: new Date(2026, 0, 1) }));
vi.mock("@/lib/prisma", () => {
  const none = { findMany: vi.fn().mockResolvedValue([]) };
  return {
    prisma: {
      payment: {
        findMany: vi.fn(async (args: any) => {
          const start = args.cursor ? payments.findIndex((p) => p.id === args.cursor.id) + 1 : 0;
          return payments.slice(start, start + args.take);
        }),
      },
      church: { findUnique: vi.fn().mockResolvedValue({ id: "c1", name: "Org" }) },
      donor: none, givingLink: none, user: none, finixTransfer: none, finixPaymentInstrumentSnapshot: none,
      finixRefundOrReversal: none, finixDispute: none, bankReturn: none, finixSettlement: none, finixFee: none, finixFundingTransferAttempt: none,
    },
  };
});

describe("transaction exports", () => {
  it("includes every payment, past the old 2,000 cap and across batches", async () => {
    const rows = await resolveTransactionExportRows({ churchId: "c1" }, { periodStart: null, periodEnd: null, generatedAt: new Date() } as never);
    expect(rows).toHaveLength(total);
  });
  it("is refused rather than cut off", () => {
    expect(() => assertExportComplete(100_001)).toThrow(ExportTooLargeError);
    expect(() => assertExportComplete(100_000)).not.toThrow();
  });
});
