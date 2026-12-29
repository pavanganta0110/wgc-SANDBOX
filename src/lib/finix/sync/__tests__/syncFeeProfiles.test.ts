import { describe, it, expect, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  church: { findMany: vi.fn() },
  finixMerchantProfile: { upsert: vi.fn() },
  finixFeeProfile: { upsert: vi.fn() },
  churchPricing: { upsert: vi.fn(async () => ({ churchId: "good" })) },
}));
const finixMock = vi.hoisted(() => ({
  getMerchant: vi.fn(),
  getMerchantProfile: vi.fn(async () => ({ fee_profile: "FP1" })),
  getFeeProfile: vi.fn(async () => ({ basis_points: 200, fixed_fee: 25 })),
  listFeeProfiles: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/finix/client", () => ({ finixClient: finixMock }));
vi.mock("@/lib/finix/redact", () => ({ redactFinixPayload: (x: unknown) => x }));

import { syncChurchPricingForMerchantProfile } from "../syncFeeProfiles";

describe("syncChurchPricingForMerchantProfile", () => {
  it("still finds the church after another church's merchant lookup fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    prismaMock.church.findMany.mockResolvedValue([
      { id: "bad", finixMerchantId: "MU_missing" },
      { id: "good", finixMerchantId: "MU_good" },
    ]);
    finixMock.getMerchant.mockImplementation(async (id: string) => {
      if (id === "MU_missing") throw new Error("Merchant not found");
      return { merchant_profile: "MP1" };
    });

    await expect(syncChurchPricingForMerchantProfile("MP1")).resolves.toEqual({ churchId: "good" });
    expect(prismaMock.churchPricing.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { churchId: "good" } }));
  });
});
