import { beforeEach, describe, expect, it } from "vitest";
import {
  REQUESTS_PER_ADDRESS,
  WRONG_PER_ACCOUNT,
  WRONG_PER_ACCOUNT_AND_ADDRESS,
  WRONG_PER_ADDRESS,
  resetLoginThrottle,
  startLoginAttempt,
} from "../loginThrottle";

const T = 1_000_000_000;
const ok = (a: ReturnType<typeof startLoginAttempt>) => {
  if (!a.allowed) throw new Error("refused");
  return a;
};

describe("startLoginAttempt", () => {
  beforeEach(resetLoginThrottle);

  it("lets a whole office sign in from one address", () => {
    for (let i = 0; i < REQUESTS_PER_ADDRESS; i++) ok(startLoginAttempt("1.1.1.1", `p${i}@x.test`, T + i)).right();
    expect(startLoginAttempt("1.1.1.1", "late@x.test", T + 1000).allowed).toBe(false);
    expect(startLoginAttempt("1.1.1.1", "late@x.test", T + 61_000).allowed).toBe(true);
  });

  it("stops guessing one account from one address, even all at once", () => {
    const made = Array.from({ length: 100 }, () => startLoginAttempt("1.1.1.1", "a@x.test", T)).filter((a) => a.allowed);
    expect(made).toHaveLength(WRONG_PER_ACCOUNT_AND_ADDRESS);
    // the owner elsewhere is not locked out by that one address
    expect(startLoginAttempt("2.2.2.2", "a@x.test", T).allowed).toBe(true);
  });

  it("stops guessing one account from many addresses, whatever the email's case", () => {
    let allowed = 0;
    for (let i = 0; i < 100; i++) {
      const a = startLoginAttempt(`3.3.3.${i}`, i % 2 ? "B@x.test " : "b@x.test", T + i);
      if (a.allowed) {
        allowed++;
        a.wrong();
      }
    }
    expect(allowed).toBe(WRONG_PER_ACCOUNT);
    expect(startLoginAttempt("4.4.4.4", "b@x.test", T + 16 * 60_000).allowed).toBe(true);
  });

  it("stops one address trying many accounts", () => {
    for (let i = 0; i < WRONG_PER_ADDRESS; i++) ok(startLoginAttempt("5.5.5.5", `s${i}@x.test`, T + i)).wrong();
    expect(startLoginAttempt("5.5.5.5", "next@x.test", T + 100).allowed).toBe(false);
  });

  it("forgets typos once the owner gets in", () => {
    for (let i = 0; i < 5; i++) ok(startLoginAttempt("6.6.6.6", "c@x.test", T + i)).wrong();
    ok(startLoginAttempt("6.6.6.6", "c@x.test", T + 10)).right();
    for (let i = 0; i < WRONG_PER_ACCOUNT_AND_ADDRESS; i++) ok(startLoginAttempt("6.6.6.6", "c@x.test", T + 20 + i)).wrong();
  });

  it("does not count an attempt that failed on our side", () => {
    for (let i = 0; i < 50; i++) ok(startLoginAttempt("7.7.7.7", "d@x.test", T + i)).release();
  });
});
