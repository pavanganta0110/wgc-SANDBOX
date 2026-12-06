import { describe, it, expect } from "vitest";
import { DEFAULT_RATES } from "@/lib/giving/feeRates";
import { recurringChargePaymentData } from "../recurringChargePayment";

const input = (type: string, covers: boolean, charged: number) => ({
  churchId: "church-A",
  subscription: { finixSubscriptionId: "SUB1", donationAmountCents: 10000, donorCoversFee: covers } as never,
  instrument: { paymentMethodType: type, cardBrand: null, donorId: "D1" },
  rates: DEFAULT_RATES,
  charge: { finixTransferId: "TR1", amountCents: charged, sourceInstrumentId: "PI1", buyerIdentityId: null, isBank: false, cardBrand: null, state: "SUCCEEDED", chargedAt: new Date("2026-11-24T00:00:00Z") },
});

describe("recurringChargePaymentData", () => {
  it("records a stored BANK_ACCOUNT instrument as a bank gift with the bank fee", () => {
    expect(recurringChargePaymentData(input("BANK_ACCOUNT", false, 10000))).toMatchObject({ paymentMethodType: "BANK_ACCOUNT", cardBrand: "NONE", percentageBps: 0, fixedFeeCents: 25, merchantExpectedNetCents: 9975 });
    expect(recurringChargePaymentData(input("BANK_ACCOUNT", true, 10025))).toMatchObject({ paymentMethodType: "BANK_ACCOUNT", feeCoveredCents: 25, merchantExpectedNetCents: 10000 });
  });

  it("still records a card as a card", () => {
    expect(recurringChargePaymentData(input("PAYMENT_CARD", false, 10000))).toMatchObject({ paymentMethodType: "PAYMENT_CARD", percentageBps: 240, merchantExpectedNetCents: 9735 });
  });
});
