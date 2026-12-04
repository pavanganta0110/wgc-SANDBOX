import { describe, expect, it } from "vitest";
import { calculateWgcFeeAmounts } from "../feeCalculator";
import { DEFAULT_RATES, donorFacingRates, parseFeeRates, raisedRates } from "../feeRates";

const own = { ...DEFAULT_RATES, orgCardBps: 200, coveredMastercardBps: 300, recurringCardBps: 220, recurringCoveredBps: 280 };
const charge = (extra: object, rates = own) => calculateWgcFeeAmounts({ donationAmountCents: 10000, paymentMethod: "CARD", donorCoversFee: false, rates, ...extra });

describe("organization rates", () => {
  it("prices a gift the same as before when no rates are passed", () => {
    for (const extra of [{}, { donorCoversFee: true, cardBrand: "MASTERCARD" }, { paymentMethod: "ACH" as const }, { isRecurring: true, donorCoversFee: true }]) {
      expect(charge(extra, DEFAULT_RATES)).toEqual(calculateWgcFeeAmounts({ donationAmountCents: 10000, paymentMethod: "CARD", donorCoversFee: false, ...extra }));
    }
  });

  it("uses the organization's own rates", () => {
    expect(charge({ cardBrand: "VISA" }).expectedFeeCents).toBe(225);
    expect(charge({ cardBrand: "MASTERCARD", donorCoversFee: true }).amountToChargeCents).toBe(10300);
    expect(charge({ isRecurring: true }).expectedFeeCents).toBe(245);
    expect(charge({ isRecurring: true, donorCoversFee: true }).amountToChargeCents).toBe(10280);
  });

  it("refuses typing slips, fractions and missing fields", () => {
    for (const bad of [{ ...DEFAULT_RATES, recurringCardBps: 2400 }, { ...DEFAULT_RATES, orgAchFixedCents: 2500 }, { ...DEFAULT_RATES, orgCardBps: 2.3 }, { ...DEFAULT_RATES, orgCardBps: -1 }, { orgCardBps: 230 }, null]) {
      expect(parseFeeRates(bad)).toHaveProperty("error");
    }
    expect(parseFeeRates(own)).toEqual({ rates: own });
  });

  it("reports only the rates that went up", () => {
    expect(raisedRates(DEFAULT_RATES, { ...own, orgAmexBps: 400 })).toEqual(["orgAmexBps"]);
    expect(raisedRates(DEFAULT_RATES, own)).toEqual([]);
  });

  it("keeps an organization's own one-time rates off public pages", () => {
    expect(donorFacingRates(own)).toEqual({ ...own, orgCardBps: 230 });
  });
});
