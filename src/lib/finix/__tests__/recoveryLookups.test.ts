import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/monitoring/finixHealth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/monitoring/finixHealth")>("@/lib/monitoring/finixHealth");
  return { ...actual, recordFinixTechnicalFailure: vi.fn() };
});

const reply = (status: number, body: unknown) =>
  ({ ok: status < 300, status, headers: { get: () => null }, text: async () => JSON.stringify(body) }) as unknown as Response;

async function client() {
  vi.resetModules();
  return (await import("../client")).finixClient;
}

beforeEach(() => {
  vi.stubEnv("FINIX_USERNAME", "test");
  vi.stubEnv("FINIX_PASSWORD", "test");
  vi.stubEnv("FINIX_BASE_URL", "https://finix.example.test");
});

// Response shapes as written in Finix's public API reference (docs.finix.com, read 2026-12-05).
describe("lookups that recovery depends on", () => {
  it("reads every page of subscriptions, under either list name", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(reply(200, { _embedded: { Subscription: [{ id: "S1" }] }, page: { next_cursor: "c1" } }))
      .mockResolvedValueOnce(reply(200, { _embedded: { subscriptions: [{ id: "S2" }] }, page: {} }));
    vi.stubGlobal("fetch", fetch);

    const result = await (await client()).listSubscriptions("MU1");

    expect(result._embedded.subscriptions.map((s: any) => s.id)).toEqual(["S1", "S2"]);
    expect(String(fetch.mock.calls[1][0])).toContain("after_cursor=c1");
  });

  it("does not call a reused idempotency id a refusal", async () => {
    const duplicate = { total: 1, _embedded: { errors: [{ code: "UNKNOWN", transfer: "TR1", message: "Duplicate transfer TR1 already exists with idempotency ID abc" }] } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(422, duplicate)));
    const finix = await client();
    const { isDefinitiveRefusal } = await import("@/lib/payments/chargeFailure");

    const error = await finix.createTransfer({ idempotency_id: "abc", fraud_session_id: "f" }).catch((e: unknown) => e);

    expect(isDefinitiveRefusal(error)).toBe(false);
  });
});
