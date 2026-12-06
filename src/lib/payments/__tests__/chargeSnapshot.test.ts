import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: { chargeSnapshot: { upsert: vi.fn(), findUnique: vi.fn() } } }));

import { prisma } from "@/lib/prisma";
import { ChargeNotSavedError, saveChargeSnapshot } from "@/lib/payments/chargeSnapshot";

const upsert = vi.mocked(prisma.chargeSnapshot.upsert);

describe("saving what a charge is for, before requesting it", () => {
  beforeEach(() => vi.clearAllMocks());

  it("tries again after a passing database error", async () => {
    upsert.mockRejectedValueOnce(new Error("too many connections")).mockResolvedValue({} as never);
    await saveChargeSnapshot("k", "GIFT", "c", { amount: 1 });
    expect(upsert).toHaveBeenCalledTimes(2);
  });

  it("throws when it cannot be saved, so the charge is not requested", async () => {
    upsert.mockRejectedValue(new Error("too many connections"));
    await expect(saveChargeSnapshot("k", "GIFT", "c", {})).rejects.toBeInstanceOf(ChargeNotSavedError);
    expect(upsert).toHaveBeenCalledTimes(3);
  });
});
