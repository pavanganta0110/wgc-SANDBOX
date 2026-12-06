import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import {
  LAST_UPDATED,
  HEADLINES,
  LIMIT_GROUPS,
  ENVIRONMENTS,
  TEST_HISTORY,
  OPEN_PROBLEMS,
  COST_TABLE,
} from "../data";
import { REQUESTS_PER_ADDRESS } from "@/lib/auth/loginThrottle";
import { MAX_GIFTS_PER_ADDRESS } from "@/lib/giving/donationRateLimit";
import { API_RATE_LIMIT_PER_MINUTE } from "@/lib/api/apiRateLimit";
import {
  OTP_MAX_SENDS_PER_ACCOUNT_PER_HOUR,
  OTP_MAX_SENDS_PER_ACCOUNT_PER_DAY,
  OTP_MAX_SENDS_PER_PHONE_PER_DAY,
  OTP_MAX_SENDS_PER_IP_PER_HOUR,
} from "@/lib/auth/otpSendLimits";

const rows = LIMIT_GROUPS.flatMap((g) => g.rows);
const find = (text: string) => rows.find((r) => r.name.includes(text));

describe("platform limits page data", () => {
  it("has a real date that is not in the future", () => {
    expect(LAST_UPDATED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Date(`${LAST_UPDATED}T00:00:00Z`).getTime()).toBeLessThanOrEqual(Date.now() + 24 * 3600 * 1000);
  });

  it("shows the limits the code really enforces", () => {
    expect(find("Gift requests")?.value).toContain(String(MAX_GIFTS_PER_ADDRESS));
    expect(find("Organization sign-in requests")?.value).toContain(String(REQUESTS_PER_ADDRESS));
    expect(find("API requests")?.value).toContain(String(API_RATE_LIMIT_PER_MINUTE));
    const codes = find("Text or email codes");
    expect(codes?.value).toContain(`${OTP_MAX_SENDS_PER_ACCOUNT_PER_HOUR} an hour`);
    expect(codes?.value).toContain(`${OTP_MAX_SENDS_PER_ACCOUNT_PER_DAY} a day`);
    expect(codes?.note).toContain(`${OTP_MAX_SENDS_PER_PHONE_PER_DAY} a day per phone`);
    expect(codes?.note).toContain(`${OTP_MAX_SENDS_PER_IP_PER_HOUR} an hour per address`);
  });

  it("is never silent about where a number comes from", () => {
    for (const h of HEADLINES) expect(h.evidence).toBeTruthy();
    for (const r of rows) expect(r.evidence).toBeTruthy();
    expect(rows.filter((r) => r.evidence === "UNKNOWN").length).toBeGreaterThan(0);
  });

  it("fills every table", () => {
    for (const list of [HEADLINES, ENVIRONMENTS, TEST_HISTORY, OPEN_PROBLEMS, COST_TABLE]) expect(list.length).toBeGreaterThan(0);
    for (const p of OPEN_PROBLEMS) expect(["High", "Medium", "Low"]).toContain(p.severity);
  });
});
