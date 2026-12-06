import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: { merchantPricing: { findFirst: vi.fn() }, church: { findUnique: vi.fn() } },
}));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

import { ACH_LARGE_GIFT_FEE_APPROVED_FROM, achLargeGiftFeeFromApproval } from "../achLargeGiftFee";
import { calculateWgcFeeAmounts } from "../feeCalculator";
import { DEFAULT_RATES, FeeRates, HIGHEST_RATES, parseFeeRates } from "../feeRates";
import { getFeeRates } from "../merchantRates";
import { resolveWgcTransferFeeStrategy } from "../serverFeeStrategy";
import { recurringCoveredFeeCents } from "@/lib/subscriptions/recurringCoveredFee";

const AFTER = new Date("2027-01-15T12:00:00Z");
const NEW_ORG: FeeRates = { ...DEFAULT_RATES, achLargeGiftFeeCents: 300, achLargeGiftThresholdCents: 10000, achLargeGiftRecurring: 1 };
const ach = (donationAmountCents: number, donorCoversFee: boolean, rates: FeeRates = NEW_ORG, isRecurring = false) =>
  calculateWgcFeeAmounts({ donationAmountCents, paymentMethod: "ACH", donorCoversFee, isRecurring, rates });

describe("large-gift bank fee, calculator", () => {
  it("donor-covered: $3.00 at exactly $100.00, $100.01 and $350.00 (replaces the 25 cents)", () => {
    for (const cents of [10000, 10001, 35000]) {
      const r = ach(cents, true);
      expect(r.supplementalFeeCents).toBe(300);
      expect(r.expectedFeeCents).toBe(300);
      expect(r.amountToChargeCents).toBe(cents + 300);
      expect(r.fixedFeeCents).toBe(300);
    }
  });

  it("donor-covered: $99.99 stays 25 cents", () => {
    const r = ach(9999, true);
    expect(r.supplementalFeeCents).toBe(25);
    expect(r.amountToChargeCents).toBe(10024);
  });

  it("organization absorbs: always 25 cents, whatever the amount", () => {
    for (const cents of [9999, 10000, 10001, 35000, 5_000_000]) {
      const r = ach(cents, false);
      expect(r.feePaidBy).toBe("ORGANIZATION");
      expect(r.expectedFeeCents).toBe(25);
      expect(r.amountToChargeCents).toBe(cents);
      expect(r.supplementalFeeCents).toBe(0);
    }
  });

  it("is a flat fee, so the donor's total is the gift plus exactly the fee (no rounding)", () => {
    for (const cents of [10000, 10001, 12345, 99999999]) {
      const r = ach(cents, true);
      expect(r.amountToChargeCents - cents).toBe(r.expectedFeeCents);
    }
  });

  it("does not touch card fees", () => {
    for (const covers of [true, false]) {
      for (const cents of [9999, 10000, 35000]) {
        expect(calculateWgcFeeAmounts({ donationAmountCents: cents, paymentMethod: "CARD", cardBrand: "VISA", donorCoversFee: covers, rates: NEW_ORG })).toEqual(
          calculateWgcFeeAmounts({ donationAmountCents: cents, paymentMethod: "CARD", cardBrand: "VISA", donorCoversFee: covers, rates: DEFAULT_RATES })
        );
      }
    }
  });

  it("an organization without the rule (every existing one) is priced exactly as before", () => {
    for (const cents of [9999, 10000, 10001, 35000]) {
      for (const covers of [true, false]) {
        expect(ach(cents, covers, DEFAULT_RATES)).toEqual(calculateWgcFeeAmounts({ donationAmountCents: cents, paymentMethod: "ACH", donorCoversFee: covers }));
        expect(ach(cents, covers, DEFAULT_RATES).expectedFeeCents).toBe(25);
      }
    }
  });

  it("an organization with its own custom bank rates and no rule keeps them", () => {
    const custom: FeeRates = { ...DEFAULT_RATES, coveredAchFixedCents: 40, orgAchFixedCents: 30 };
    expect(ach(35000, true, custom).expectedFeeCents).toBe(40);
    expect(ach(35000, false, custom).expectedFeeCents).toBe(30);
  });

  it("recurring bank gifts: same rule, only when switched on for recurring", () => {
    expect(ach(10000, true, NEW_ORG, true).expectedFeeCents).toBe(300);
    expect(ach(9999, true, NEW_ORG, true).expectedFeeCents).toBe(25);
    expect(ach(35000, false, NEW_ORG, true).expectedFeeCents).toBe(25);
    expect(ach(35000, true, { ...NEW_ORG, achLargeGiftRecurring: 0 }, true).expectedFeeCents).toBe(25);
  });

  it("ignores a rule with a zero fee or zero threshold", () => {
    expect(ach(35000, true, { ...DEFAULT_RATES, achLargeGiftFeeCents: 0, achLargeGiftThresholdCents: 10000 }).expectedFeeCents).toBe(25);
    expect(ach(35000, true, { ...DEFAULT_RATES, achLargeGiftFeeCents: 300, achLargeGiftThresholdCents: 0 }).expectedFeeCents).toBe(25);
  });
});

describe("large-gift bank fee, what Finix is told", () => {
  beforeEach(() => {
    process.env.WGC_DONOR_COVERED_ZERO_FEE_PROFILE_ID = "FP_ZERO";
    process.env.WGC_ORGANIZATION_PAID_FEE_PROFILE_ID = "FP_ORG";
  });
  const strategy = (cents: number, donorCoversFee: boolean, rates: FeeRates = NEW_ORG) => resolveWgcTransferFeeStrategy({ donationAmountCents: cents, paymentMethod: "ACH", donorCoversFee, rates });

  it("donor-covered $350.00: zero-fee profile, charged $353.00, supplemental fee $3.00 = the fee shown", () => {
    const s = strategy(35000, true);
    expect(s.feeProfileId).toBe("FP_ZERO");
    expect(s.amountToChargeCents).toBe(35300);
    expect(s.transferSupplementalFeeCents).toBe(300);
    expect(s.transferSupplementalFeeCents).toBe(s.expectedFeeCents);
    expect(s.amountToChargeCents - 35000).toBe(s.transferSupplementalFeeCents);
  });

  it("organization-absorbed $350.00: the shared organization-paid profile, nothing added, donor charged $350.00", () => {
    const s = strategy(35000, false);
    expect(s.feeProfileId).toBe("FP_ORG");
    expect(s.amountToChargeCents).toBe(35000);
    expect(s.transferSupplementalFeeCents).toBe(0);
  });

  it("donor-covered $99.99: supplemental 25 cents", () => {
    const s = strategy(9999, true);
    expect(s.transferSupplementalFeeCents).toBe(25);
    expect(s.amountToChargeCents).toBe(10024);
  });
});

describe("large-gift bank fee, which organizations get it", () => {
  const OLD = process.env.FINIX_RECURRING_COVERED_FEE_SINCE;
  afterEach(() => {
    process.env.FINIX_RECURRING_COVERED_FEE_SINCE = OLD;
    if (OLD === undefined) delete process.env.FINIX_RECURRING_COVERED_FEE_SINCE;
    vi.clearAllMocks();
  });
  beforeEach(() => {
    mockPrisma.merchantPricing.findFirst.mockResolvedValue(null);
  });

  it("cutoff: before is old, from midnight Central 2026-12-06 is new", () => {
    expect(achLargeGiftFeeFromApproval(new Date("2026-12-06T05:59:59Z"))).toBeNull();
    expect(achLargeGiftFeeFromApproval(new Date("2025-01-01T00:00:00Z"))).toBeNull();
    expect(achLargeGiftFeeFromApproval(ACH_LARGE_GIFT_FEE_APPROVED_FROM)).toEqual(ACH_LARGE_GIFT_FEE_APPROVED_FROM);
    const later = new Date("2027-03-01T12:00:00Z");
    expect(achLargeGiftFeeFromApproval(later)).toEqual(later);
  });

  it("an organization with no marker gets exactly the standard rates", async () => {
    mockPrisma.church.findUnique.mockResolvedValue({ achLargeGiftFeeFrom: null });
    expect(await getFeeRates("old", AFTER)).toEqual(DEFAULT_RATES);
  });

  it("an organization with a marker gets $3.00 from $100.00; recurring only when the collection job is on", async () => {
    mockPrisma.church.findUnique.mockResolvedValue({ achLargeGiftFeeFrom: new Date("2026-12-07T00:00:00Z") });
    delete process.env.FINIX_RECURRING_COVERED_FEE_SINCE;
    expect(await getFeeRates("new", AFTER)).toEqual({ ...DEFAULT_RATES, achLargeGiftFeeCents: 300, achLargeGiftThresholdCents: 10000, achLargeGiftRecurring: 0 });
    process.env.FINIX_RECURRING_COVERED_FEE_SINCE = "2026-12-01";
    expect((await getFeeRates("new", AFTER)).achLargeGiftRecurring).toBe(1);
  });

  it("a marker in the future of the charge time does not apply yet", async () => {
    mockPrisma.church.findUnique.mockResolvedValue({ achLargeGiftFeeFrom: new Date("2026-12-07T00:00:00Z") });
    expect(await getFeeRates("new", new Date("2026-12-06T10:00:00Z"))).toEqual(DEFAULT_RATES);
  });

  it("an organization with its own pricing row and no marker keeps its own rates", async () => {
    const custom = { ...DEFAULT_RATES, orgAmexBps: 400 };
    mockPrisma.merchantPricing.findFirst.mockResolvedValue({ ratesJson: custom });
    mockPrisma.church.findUnique.mockResolvedValue({ achLargeGiftFeeFrom: null });
    expect(await getFeeRates("old-custom", AFTER)).toEqual(custom);
  });

  it("staff's override wins: switching it off for a new organization, or turning it on for an old one", async () => {
    mockPrisma.church.findUnique.mockResolvedValue({ achLargeGiftFeeFrom: new Date("2026-12-07T00:00:00Z") });
    mockPrisma.merchantPricing.findFirst.mockResolvedValue({ ratesJson: { ...DEFAULT_RATES, achLargeGiftFeeCents: 0 } });
    expect(await getFeeRates("new-off", AFTER)).toEqual({ ...DEFAULT_RATES });
    mockPrisma.church.findUnique.mockResolvedValue({ achLargeGiftFeeFrom: null });
    mockPrisma.merchantPricing.findFirst.mockResolvedValue({ ratesJson: { ...DEFAULT_RATES, achLargeGiftFeeCents: 200, achLargeGiftThresholdCents: 50000 } });
    const r = await getFeeRates("old-on", AFTER);
    expect(r.achLargeGiftFeeCents).toBe(200);
    expect(r.achLargeGiftThresholdCents).toBe(50000);
  });

  it("parseFeeRates accepts the optional override and refuses a bad one", () => {
    expect(parseFeeRates({ ...DEFAULT_RATES, achLargeGiftFeeCents: 300, achLargeGiftThresholdCents: 10000 })).toEqual({ rates: { ...DEFAULT_RATES, achLargeGiftFeeCents: 300, achLargeGiftThresholdCents: 10000 } });
    for (const bad of [{ achLargeGiftFeeCents: -1 }, { achLargeGiftFeeCents: 3.5 }, { achLargeGiftFeeCents: 5000 }, { achLargeGiftThresholdCents: "100" }]) {
      expect(parseFeeRates({ ...DEFAULT_RATES, ...bad })).toHaveProperty("error");
    }
  });
});

describe("large-gift bank fee, recurring covered-fee collection", () => {
  it("a covered recurring bank gift of $350.00 charged $353.00 with Finix billing 25 cents: collects $2.75", () => {
    expect(recurringCoveredFeeCents({ chargedCents: 35300, donationCents: 35000, billedSubscriptionFeeCents: 25, bank: true })).toBe(275);
  });
  it("an ordinary covered bank gift (charged +25, billed 25) collects nothing", () => {
    expect(recurringCoveredFeeCents({ chargedCents: 10025, donationCents: 10000, billedSubscriptionFeeCents: 25, bank: true })).toBe(0);
  });
  it("refuses a charge larger than any organization's rates could produce", () => {
    expect(recurringCoveredFeeCents({ chargedCents: 35000 + 1500, donationCents: 35000, billedSubscriptionFeeCents: 25, bank: true })).toBe(0);
  });
  it("highest rates bound the bank charge at donation + max large-gift fee", () => {
    expect(calculateWgcFeeAmounts({ donationAmountCents: 100, paymentMethod: "ACH", donorCoversFee: true, isRecurring: true, rates: HIGHEST_RATES }).amountToChargeCents).toBe(1100);
  });
});
