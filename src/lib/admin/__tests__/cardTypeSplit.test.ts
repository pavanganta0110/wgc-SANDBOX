import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: vi.fn(),
    finixRefundOrReversal: { aggregate: vi.fn(async () => ({ _sum: { amountCents: 0 } })) },
    bankReturn: { aggregate: vi.fn(async () => ({ _sum: { amountCents: 0 } })) },
    church: { count: vi.fn(async () => 0) },
  },
}));

import { prisma } from "@/lib/prisma";
import { loadPlatformMetrics, resolveAdminPeriod } from "../platformMetrics";
import { cardTypeSplit } from "../cardTypeSplit";

const sum = (rows: { amountCents: number; count: number }[]) =>
  rows.reduce((s, r) => ({ amountCents: s.amountCents + r.amountCents, count: s.count + r.count }), { amountCents: 0, count: 0 });

const row = (card_type: string | null, amount: number, count: number, method = "CARD") => ({
  method,
  card_type,
  card_brand: null,
  amount: BigInt(amount),
  count: BigInt(count),
});

describe("Card tile debit/credit split", () => {
  beforeEach(() => vi.mocked(prisma.$queryRaw).mockReset());

  const load = async (rows: unknown[]) => {
    vi.mocked(prisma.$queryRaw)
      .mockResolvedValueOnce(rows) // breakdown
      .mockResolvedValue([]); // every other raw query
    return loadPlatformMetrics(resolveAdminPeriod("ytd", new Date("2026-12-08T12:00:00Z")));
  };

  it("adds up to the Card total, with missing and unrecognised types as Unknown", async () => {
    const m = await load([
      row("DEBIT", 6000, 3),
      row("CREDIT", 9000, 4),
      row("PREPAID", 500, 1),
      row(null, 700, 2),
      row("HSA_FSA", 300, 1),
      row(null, 8000, 5, "ACH"),
    ]);
    const split = cardTypeSplit(m.byCardType);
    expect(split.map((r) => [r.label, r.amountCents, r.count])).toEqual([
      ["Debit", 6000, 3],
      ["Credit", 9000, 4],
      ["Prepaid", 500, 1],
      ["Unknown type", 1000, 3],
    ]);
    expect(sum(split)).toEqual(m.byMethod.CARD);
  });

  it("hides prepaid and unknown when there are none", async () => {
    const m = await load([row("DEBIT", 621806, 38), row("CREDIT", 919149, 54)]);
    const split = cardTypeSplit(m.byCardType);
    expect(split.map((r) => [r.label, r.percent])).toEqual([
      ["Debit", 40],
      ["Credit", 60],
    ]);
    expect(sum(split)).toEqual(m.byMethod.CARD);
  });
});
