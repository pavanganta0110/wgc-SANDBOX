import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError } from "@/lib/auth/errors";
import { DEFAULT_RATES } from "@/lib/giving/feeRates";

const m = vi.hoisted(() => ({ requirePricingAdmin: vi.fn(), save: vi.fn(), sync: vi.fn(), church: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/auth/requirePricingAdmin", () => ({ requirePricingAdmin: m.requirePricingAdmin }));
vi.mock("@/lib/audit", () => ({ createAuditLog: m.audit }));
vi.mock("@/lib/prisma", () => ({ prisma: { church: { findUnique: m.church } } }));
vi.mock("@/lib/finix/client", () => ({ finixClient: {} }));
vi.mock("@/lib/giving/merchantPricing", () => ({ saveMerchantPricing: m.save, syncRecurringPriceToFinix: m.sync, cancelScheduledPricing: vi.fn(), PricingError: class extends Error {} }));

import { POST } from "../route";

const post = (body: object) => POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ churchId: "c1" }) });

beforeEach(() => {
  vi.clearAllMocks();
  m.requirePricingAdmin.mockResolvedValue({ userId: "u1", email: "admin@example.test" });
  m.church.mockResolvedValue({ id: "c1" });
  m.save.mockResolvedValue({ id: "p1", effectiveAt: new Date(0) });
  m.sync.mockResolvedValue({ outcome: "not_needed" });
});

describe("admin pricing API", () => {
  it("is closed to anyone without pricing permission", async () => {
    m.requirePricingAdmin.mockRejectedValue(new ForbiddenError("no"));
    expect((await post({ rates: DEFAULT_RATES, confirm: true })).status).toBe(403);
    expect(m.save).not.toHaveBeenCalled();
  });

  it("needs confirmation, valid rates and an existing organization", async () => {
    expect((await post({ rates: DEFAULT_RATES })).status).toBe(400);
    expect((await post({ rates: { ...DEFAULT_RATES, orgCardBps: 2400 }, confirm: true })).status).toBe(400);
    expect((await post({ rates: DEFAULT_RATES, confirm: true, baseFeeProfileId: "../merchants" })).status).toBe(400);
    m.church.mockResolvedValue(null);
    expect((await post({ rates: DEFAULT_RATES, confirm: true })).status).toBe(404);
    expect(m.save).not.toHaveBeenCalled();
  });

  it("saves, records who did it, and updates Finix for a change that starts now", async () => {
    expect((await post({ rates: DEFAULT_RATES, confirm: true })).status).toBe(200);
    expect(m.save.mock.calls[0][0]).toMatchObject({ churchId: "c1", actor: { userId: "u1" } });
    expect(m.audit).toHaveBeenCalled();
    expect(m.sync).toHaveBeenCalledWith("c1");
  });
});
