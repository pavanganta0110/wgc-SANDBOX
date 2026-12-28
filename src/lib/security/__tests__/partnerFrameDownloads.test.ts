import { describe, it, expect, vi, afterEach } from "vitest";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";

const PARTNER = "https://app.cvcampusos.com";

async function headersFor(path: string) {
  vi.resetModules();
  vi.stubEnv("EMBED_PARTNER_FRAME_ANCESTORS", PARTNER);
  const { default: nextConfig } = await import("../../../../next.config");
  const res = await unstable_getResponseFromNextConfig({ url: `https://www.wgcpayments.com${path}`, nextConfig });
  return { xfo: res.headers.get("x-frame-options"), csp: res.headers.get("content-security-policy") ?? "" };
}

describe("downloads inside a partner's frame", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    "/api/merchant/donors/export",
    "/api/merchant/donors/analytics/export",
    "/api/merchant/transactions/payments/export",
    "/api/merchant/invoices/abc/pdf",
  ])("lets the partner's frame load %s", async (path) => {
    const { xfo, csp } = await headersFor(path);
    expect(xfo).not.toBe("SAMEORIGIN");
    expect(csp).toContain(`frame-ancestors 'self' ${PARTNER}`);
  });

  it.each(["/api/admin/documents", "/admin"])("keeps %s unframable", async (path) => {
    const { xfo, csp } = await headersFor(path);
    expect(xfo).toBe("SAMEORIGIN");
    expect(csp).not.toContain(PARTNER);
  });
});
