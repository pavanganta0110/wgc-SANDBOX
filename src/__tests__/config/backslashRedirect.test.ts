import { describe, it, expect } from "vitest";
// @ts-expect-error Next ships this matcher without types; it is the one Next itself uses for these rules.
import { pathToRegexp } from "next/dist/compiled/path-to-regexp";
import nextConfig from "../../../next.config";

async function matches(path: string): Promise<boolean> {
  const redirects = await (nextConfig as { redirects: () => Promise<{ source: string }[]> }).redirects();
  const rule = redirects.find((r) => r.source.endsWith("%5C"));
  return pathToRegexp(rule!.source).test(path);
}

describe("trailing backslash redirect", () => {
  it("catches the addresses that errored", async () => {
    expect(await matches("/start%5C")).toBe(true);
    expect(await matches("/api/health/giving%5C")).toBe(true);
  });

  it("leaves normal addresses and anything that could name another site alone", async () => {
    for (const path of ["/start", "//evil%5C", "/%5Cevil%5C", "/evil.com%5C"]) expect(await matches(path)).toBe(false);
  });
});

describe("trailing encoded slash redirect", () => {
  it("catches the webhook address that errored, in either letter case", async () => {
    const redirects = await (nextConfig as { redirects: () => Promise<{ source: string }[]> }).redirects();
    const rule = pathToRegexp(redirects.find((r) => r.source.endsWith("%2F"))!.source);
    expect(rule.test("/api/webhooks/finix%2f")).toBe(true);
    expect(rule.test("/api/webhooks/finix%2F")).toBe(true);
    for (const path of ["/api/webhooks/finix", "//evil%2F", "/%2Fevil%2F", "/evil.com%2F"]) expect(rule.test(path)).toBe(false);
  });
});
