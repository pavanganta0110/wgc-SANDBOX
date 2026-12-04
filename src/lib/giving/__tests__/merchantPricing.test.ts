import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RATES } from "../feeRates";

const { db, finix } = vi.hoisted(() => ({
  db: {
    merchantPricing: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    church: { findUnique: vi.fn() },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  },
  finix: { getMerchant: vi.fn(), getMerchantProfile: vi.fn(), getFeeProfile: vi.fn(), createFeeProfile: vi.fn(), updateMerchantProfile: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/finix/client", () => ({ finixClient: finix }));

import { effectiveAtFor, saveMerchantPricing, syncRecurringPriceToFinix, updateFinixNow } from "../merchantPricing";

const NOW = new Date("2026-12-03T18:00:00Z");
const actor = { userId: "u1", email: "admin@example.test" };
const save = (rates: object, effectiveDate?: string) => saveMerchantPricing({ churchId: "c1", rates: { ...DEFAULT_RATES, ...rates }, effectiveDate, actor, now: NOW });

const source = { id: "FPown", created_at: "x", updated_at: "x", _links: {}, application: "AP1", basis_points: 0, dispute_fixed_fee: 1500, subscription_card_basis_points: 240, subscription_card_fixed_fee: 25, subscription_ach_basis_points: 0, subscription_ach_fixed_fee: 25 };
let profiles: Record<string, any>;
let attached: string | null;

beforeEach(() => {
  vi.clearAllMocks();
  db.merchantPricing.findFirst.mockResolvedValue(null);
  db.merchantPricing.count.mockResolvedValue(0);
  db.merchantPricing.create.mockImplementation(async ({ data }: any) => ({ id: "p1", ...data }));
  db.church.findUnique.mockResolvedValue({ finixMerchantId: "MU1" });
  profiles = { FPown: { ...source } };
  attached = "FPown";
  finix.getMerchant.mockResolvedValue({ merchant_profile: "MP1" });
  finix.getMerchantProfile.mockImplementation(async () => ({ id: "MP1", fee_profile: attached }));
  finix.getFeeProfile.mockImplementation(async (id: string) => profiles[id]);
  finix.createFeeProfile.mockImplementation(async (payload: any) => (profiles.FPnew = { ...payload, id: "FPnew" }));
  finix.updateMerchantProfile.mockImplementation(async (_id: string, p: any) => { attached = p.fee_profile; });
});

describe("saving organization rates", () => {
  it("starts a lower fee now", async () => {
    await save({ orgCardBps: 200 });
    expect(db.merchantPricing.create.mock.calls[0][0].data).toMatchObject({ churchId: "c1", effectiveAt: NOW, createdByUserId: "u1" });
  });

  it("holds a higher fee for 30 days", async () => {
    await expect(save({ orgCardBps: 250 })).rejects.toThrow("30 days");
    await expect(save({ orgCardBps: 250 }, "2027-01-01")).rejects.toThrow("30 days");
    expect(db.merchantPricing.create).not.toHaveBeenCalled();
    await save({ orgCardBps: 250 }, "2027-01-03");
    expect(db.merchantPricing.create).toHaveBeenCalledTimes(1);
  });

  it("lets testing switch the notice off, but never where Finix is live", async () => {
    vi.stubEnv("PRICING_NOTICE_DAYS", "0");
    await save({ orgCardBps: 250 });
    expect(db.merchantPricing.create).toHaveBeenCalledTimes(1);
    vi.stubEnv("FINIX_BASE_URL", "https://finix.live-payments-api.com");
    await expect(save({ orgCardBps: 250 })).rejects.toThrow("30 days");
    vi.unstubAllEnvs();
  });

  it("refuses a save that changes nothing, and dates in the past", async () => {
    await expect(save({})).rejects.toThrow("Nothing changed");
    expect(() => effectiveAtFor("2026-12-02", NOW)).toThrow("past");
    expect(() => effectiveAtFor("2027-02-30", NOW)).toThrow();
  });
});

describe("recurring price in Finix", () => {
  const row = (rates: object, extra: object = {}) => ({ id: "p1", ratesJson: { ...DEFAULT_RATES, ...rates }, effectiveAt: NOW, createdAt: NOW, finixAppliedAt: null, finixBaseFeeProfileId: null, ...extra });
  const rows = (current: object) => db.merchantPricing.findFirst.mockImplementation(async ({ where }: any) => (where.finixAppliedAt ? null : current));

  it("leaves Finix alone when only one-time rates changed", async () => {
    rows(row({ orgCardBps: 200 }));
    expect(await syncRecurringPriceToFinix("c1", NOW)).toEqual({ outcome: "not_needed" });
    expect(finix.getMerchant).not.toHaveBeenCalled();
  });

  it("creates a profile that keeps every other fee, then attaches it", async () => {
    rows(row({ recurringCardBps: 200 }));
    expect(await syncRecurringPriceToFinix("c1", NOW)).toEqual({ outcome: "applied" });
    expect(finix.createFeeProfile.mock.calls[0][0]).toMatchObject({ application: "AP1", dispute_fixed_fee: 1500, subscription_card_basis_points: 200 });
    expect(finix.createFeeProfile.mock.calls[0][0]).not.toHaveProperty("id");
    expect(attached).toBe("FPnew");
  });

  it("does not attach a profile Finix saved differently", async () => {
    rows(row({ recurringCardBps: 200 }));
    finix.createFeeProfile.mockImplementation(async (payload: any) => (profiles.FPnew = { ...payload, id: "FPnew", dispute_fixed_fee: 0 }));
    expect((await syncRecurringPriceToFinix("c1", NOW)).outcome).toBe("failed");
    expect(finix.updateMerchantProfile).not.toHaveBeenCalled();
  });

  it("never raises what Finix charges today unless the change had notice", async () => {
    profiles.FPown.subscription_card_basis_points = 10;
    rows(row({ recurringCardBps: 200 }));
    expect((await syncRecurringPriceToFinix("c1", NOW)).error).toContain("raise");
    expect(finix.createFeeProfile).not.toHaveBeenCalled();
    rows(row({ recurringCardBps: 200 }, { createdAt: new Date("2026-11-01T00:00:00Z") }));
    expect((await syncRecurringPriceToFinix("c1", NOW)).outcome).toBe("applied");
  });

  it("will not replace a profile that also has one-time card rates", async () => {
    profiles.FPown.basis_points = 230;
    rows(row({ recurringCardBps: 200 }));
    expect((await syncRecurringPriceToFinix("c1", NOW)).error).toContain("one-time card rates");
    expect(finix.createFeeProfile).not.toHaveBeenCalled();
  });

  it("applies a staff update only as it was shown, and an increase only with notice", async () => {
    profiles.FPown.subscription_card_basis_points = 10;
    const expected = [
      { field: "subscription_card_basis_points", from: 10, to: 240 },
      { field: "subscription_card_fixed_fee", from: 25, to: 25 },
      { field: "subscription_ach_basis_points", from: 0, to: 0 },
      { field: "subscription_ach_fixed_fee", from: 25, to: 25 },
    ];
    await expect(updateFinixNow({ churchId: "c1", noticeGiven: false, expected, now: NOW })).rejects.toThrow("notice");
    await expect(updateFinixNow({ churchId: "c1", noticeGiven: true, expected: [], now: NOW })).rejects.toThrow("Check again");
    expect(finix.createFeeProfile).not.toHaveBeenCalled();
    await updateFinixNow({ churchId: "c1", noticeGiven: true, expected, now: NOW });
    expect(attached).toBe("FPnew");
  });
});
