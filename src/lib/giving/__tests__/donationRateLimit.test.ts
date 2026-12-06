import { describe, it, expect } from "vitest";
import { checkDonationRateLimit, recordDonationRefusal, tooManyDonationRefusals, MAX_GIFTS_PER_ADDRESS, MAX_REFUSALS_PER_ADDRESS } from "../donationRateLimit";

describe("donation rate limit", () => {
  it("lets a crowd on one network give", () => {
    const allowed = Array.from({ length: 400 }, () => checkDonationRateLimit("crowd", MAX_GIFTS_PER_ADDRESS));
    expect(allowed.every(Boolean)).toBe(true);
  });

  it("stops an address after repeated refusals", () => {
    for (let i = 0; i < MAX_REFUSALS_PER_ADDRESS - 1; i++) recordDonationRefusal("tester");
    expect(tooManyDonationRefusals("tester")).toBe(false);
    recordDonationRefusal("tester");
    expect(tooManyDonationRefusals("tester")).toBe(true);
    expect(tooManyDonationRefusals("someone-else")).toBe(false);
  });

  it("keeps the lower limit for other public forms", () => {
    const allowed = Array.from({ length: 31 }, () => checkDonationRateLimit("form"));
    expect(allowed.filter(Boolean)).toHaveLength(30);
  });
});
