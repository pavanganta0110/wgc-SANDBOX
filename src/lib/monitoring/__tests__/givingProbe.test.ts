import { describe, it, expect, vi, beforeEach } from "vitest";

const mockPrisma = { givingLink: { findMany: vi.fn() } };
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

const mockLoad = vi.fn();
vi.mock("@/lib/givingLinks/loadPublicGivingPageData", () => ({ loadPublicGivingPageData: mockLoad }));

const mockUpsertIncident = vi.fn();
const mockMaybeResolveIncident = vi.fn();
vi.mock("../incidentEngine", () => ({ upsertIncident: mockUpsertIncident, maybeResolveIncident: mockMaybeResolveIncident }));

async function loadModule() {
  vi.resetModules();
  return import("../givingProbe");
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.givingLink.findMany.mockResolvedValue([{ publicSlug: "a" }, { publicSlug: "b" }]);
  mockLoad.mockResolvedValue({ ok: true });
});

describe("runGivingProbe", () => {
  it("passes when the loader returns for every active link", async () => {
    const { runGivingProbe } = await loadModule();
    const r = await runGivingProbe({ retryDelayMs: 0 });
    expect(r).toMatchObject({ ok: true, linksChecked: 2, attempts: 1 });
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it("treats a 'not found / not accepting gifts' result as healthy — that is a business state, not an outage", async () => {
    mockLoad.mockResolvedValue({ ok: false, notFound: true });
    const { runGivingProbe } = await loadModule();
    expect((await runGivingProbe({ retryDelayMs: 0 })).ok).toBe(true);
  });

  it("passes with no active links as long as the database answers", async () => {
    mockPrisma.givingLink.findMany.mockResolvedValue([]);
    const { runGivingProbe } = await loadModule();
    expect(await runGivingProbe({ retryDelayMs: 0 })).toMatchObject({ ok: true, linksChecked: 0 });
  });

  it("a single transient failure is retried and does not fail the probe", async () => {
    mockLoad.mockRejectedValueOnce(new Error("blip")).mockResolvedValue({ ok: true });
    const { runGivingProbe } = await loadModule();
    expect(await runGivingProbe({ retryDelayMs: 0 })).toMatchObject({ ok: true, attempts: 2 });
  });

  it("fails after two failed attempts, with a truncated cause (the missing-column outage)", async () => {
    mockLoad.mockRejectedValue(new Error("The column `Church.receiptUseDisplayName` does not exist in the current database."));
    const { runGivingProbe } = await loadModule();
    const r = await runGivingProbe({ retryDelayMs: 0 });
    expect(r.ok).toBe(false);
    expect(r.attempts).toBe(2);
    expect(r.error).toContain("receiptUseDisplayName");
    expect(r.error!.length).toBeLessThanOrEqual(300);
  });

  it("fails when the database never answers (timeout), instead of hanging", async () => {
    mockPrisma.givingLink.findMany.mockReturnValue(new Promise(() => {}));
    const { runGivingProbe } = await loadModule();
    const r = await runGivingProbe({ retryDelayMs: 0, attemptTimeoutMs: 20 });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/timed out/);
  });
});

describe("applyGivingProbeResult", () => {
  it("a failure opens a CRITICAL Giving Form incident and resolves nothing", async () => {
    const { applyGivingProbeResult } = await loadModule();
    await applyGivingProbeResult({ ok: false, checkedAt: new Date(), linksChecked: 0, attempts: 2, error: "boom" });
    expect(mockUpsertIncident).toHaveBeenCalledWith(expect.objectContaining({ fingerprint: "Giving Form:down", service: "Giving Form", severity: "CRITICAL" }));
    expect(mockMaybeResolveIncident).not.toHaveBeenCalled();
  });

  it("a pass tries to resolve the Giving Form incident and the passive WGC API / Supabase ones, and opens nothing", async () => {
    const { applyGivingProbeResult } = await loadModule();
    await applyGivingProbeResult({ ok: true, checkedAt: new Date(), linksChecked: 2, attempts: 1 });
    expect(mockUpsertIncident).not.toHaveBeenCalled();
    const fingerprints = mockMaybeResolveIncident.mock.calls.map((c) => c[0]);
    expect(fingerprints).toEqual(["Giving Form:down", "WGC API:degraded", "Supabase:degraded"]);
    for (const c of mockMaybeResolveIncident.mock.calls) expect(c[1]).toBe(true);
  });

  it("never throws even if incident bookkeeping fails", async () => {
    mockUpsertIncident.mockRejectedValue(new Error("db down"));
    const { applyGivingProbeResult } = await loadModule();
    await expect(applyGivingProbeResult({ ok: false, checkedAt: new Date(), linksChecked: 0, attempts: 2 })).resolves.toBeUndefined();
  });
});
