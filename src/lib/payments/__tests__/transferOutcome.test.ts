import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { attemptBlocksNewCharge, classifyTransferState, isUnresolvedTransferState } from "@/lib/payments/transferOutcome";
import { resultForDonateTransfer } from "@/components/giving/donateResult";
import UnconfirmedPaymentNotice from "@/components/giving/UnconfirmedPaymentNotice";

const reply = { transferId: "TR1", totalCents: 103, feeCoveredCents: 0, donationAmountCents: 103 };

describe("classifyTransferState", () => {
  it.each([
    ["SUCCEEDED", "succeeded"],
    ["PENDING", "pending"],
    ["FAILED", "declined"],
    ["CANCELED", "declined"],
    ["failed", "declined"],
    ["UNKNOWN", "unconfirmed"],
    ["RETURNED", "unconfirmed"],
    ["SOMETHING_NEW", "unconfirmed"],
    ["", "unconfirmed"],
    [null, "unconfirmed"],
  ])("%s is %s", (state, outcome) => {
    expect(classifyTransferState(state as string | null)).toBe(outcome);
  });
});

describe("resultForDonateTransfer", () => {
  it("shows UNKNOWN as being confirmed, never as declined", () => {
    expect(resultForDonateTransfer({ ...reply, state: "UNKNOWN" }, "declined")).toEqual({ step: "confirming", totalCents: 103, transferId: "TR1" });
  });

  it("still shows a real FAILED result as the decline", () => {
    expect(resultForDonateTransfer({ ...reply, state: "FAILED" }, "declined")).toEqual({ step: "failed", error: "declined" });
  });

  it("keeps success and pending as they were", () => {
    expect(resultForDonateTransfer({ ...reply, state: "SUCCEEDED" }, "x").step).toBe("success");
    expect(resultForDonateTransfer({ ...reply, state: "PENDING" }, "x").step).toBe("pending");
  });
});

describe("UnconfirmedPaymentNotice", () => {
  const html = renderToStaticMarkup(createElement(UnconfirmedPaymentNotice, { organizationName: "Grace Church", totalCents: 103, transferId: "TR1" }));

  it("tells the donor not to pay again and quotes the reference", () => {
    expect(html).toContain("We Are Confirming Your Payment");
    expect(html).toContain("Please do not pay again");
    expect(html).toContain("TR1");
    expect(html).not.toMatch(/declined|not been charged/i);
  });

  it("offers no way to submit again", () => {
    expect(html).not.toContain("<button");
  });
});

describe("what an UNKNOWN attempt or transfer allows", () => {
  it("never allows a new charge for the same attempt", () => {
    expect(attemptBlocksNewCharge("UNKNOWN")).toBe(true);
    expect(attemptBlocksNewCharge("FAILED")).toBe(false);
  });

  it("is still re-read from Finix, unlike a final state", () => {
    expect(isUnresolvedTransferState("UNKNOWN")).toBe(true);
    expect(isUnresolvedTransferState("FAILED")).toBe(false);
    expect(isUnresolvedTransferState("SUCCEEDED")).toBe(false);
  });
});
