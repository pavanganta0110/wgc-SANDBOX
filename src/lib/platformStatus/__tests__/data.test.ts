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
  CAPACITY,
  EVIDENCE_MEANING,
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

  it("explains every source label it uses", () => {
    const explained = new Set(EVIDENCE_MEANING.map((e) => e.tag));
    const used = [...HEADLINES.map((h) => h.evidence), ...rows.map((r) => r.evidence), ...CAPACITY.map((c) => c.evidence)];
    for (const tag of used) expect(explained.has(tag)).toBe(true);
  });

  it("says in the per-part table which part breaks first, and for every part why", () => {
    expect(CAPACITY.filter((c) => c.status === "first").length).toBeGreaterThan(0);
    for (const c of CAPACITY) {
      expect(c.part.length).toBeGreaterThan(0);
      expect(c.perMinute.length).toBeGreaterThan(0);
      expect(c.limitedBy.length).toBeGreaterThan(20);
    }
  });

  it("keeps the top of the page short: a few cards, each a number and one plain sentence", () => {
    expect(HEADLINES.length).toBeLessThanOrEqual(6);
    for (const h of HEADLINES) {
      expect(h.value.length).toBeLessThanOrEqual(40);
      expect(h.value.length).toBeGreaterThan(0);
      expect(h.detail.length).toBeLessThanOrEqual(260);
    }
    for (const label of ["Merchants", "Onboarding applications", "Our API"]) expect(HEADLINES.map((h) => h.label)).toContain(label);
  });

  it("fills every table", () => {
    for (const list of [HEADLINES, ENVIRONMENTS, TEST_HISTORY, OPEN_PROBLEMS, COST_TABLE, CAPACITY]) expect(list.length).toBeGreaterThan(0);
    for (const p of OPEN_PROBLEMS) expect(["High", "Medium", "Low"]).toContain(p.severity);
  });
});
