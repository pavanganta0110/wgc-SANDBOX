import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const load = vi.hoisted(() => vi.fn());
const pricing = vi.hoisted(() => vi.fn());
vi.mock("@/lib/givingLinks/loadPublicGivingPageData", () => ({ loadPublicGivingPageData: load, loadDonorPricing: pricing }));

import { loadPublicGivingPageDataCached as cached, clearPublicGivingPageCache } from "../cachedPublicGivingPageData";

const page = (fee: number) => ({ ok: true, church: { id: "c1" }, link: { id: "l1" }, pricing: { cardFixedFeeCents: fee } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  clearPublicGivingPageCache();
});
afterEach(() => vi.useRealTimers());

describe("cached public giving page", () => {
  it("reuses the page but reads prices again on every later view", async () => {
    load.mockResolvedValue(page(30));
    pricing.mockResolvedValue({ cardFixedFeeCents: 45 });
    expect(await cached("a")).toMatchObject({ pricing: { cardFixedFeeCents: 30 } });
    expect(await cached("a")).toMatchObject({ pricing: { cardFixedFeeCents: 45 } });
    expect(load).toHaveBeenCalledTimes(1);
    expect(pricing).toHaveBeenCalledWith("c1");
  });

  it("loads again after 30 seconds", async () => {
    load.mockResolvedValue(page(30));
    pricing.mockResolvedValue({});
    await cached("a");
    vi.advanceTimersByTime(30_001);
    await cached("a");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("shares one load between simultaneous first views", async () => {
    load.mockResolvedValue(page(30));
    pricing.mockResolvedValue({});
    await Promise.all([cached("a"), cached("a"), cached("a")]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("keeps each link separate", async () => {
    load.mockResolvedValue(page(30));
    await cached("a");
    await cached("b");
    expect(load.mock.calls).toEqual([["a"], ["b"]]);
  });

  it.each([
    [{ ok: false, notFound: true }],
    [{ ok: false, notFound: false, message: "This giving link has expired." }],
  ])("does not keep an unavailable page (%o)", async (result) => {
    load.mockResolvedValue(result);
    await cached("a");
    await cached("a");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not keep a failed load", async () => {
    load.mockRejectedValueOnce(new Error("db down")).mockResolvedValue(page(30));
    await expect(cached("a")).rejects.toThrow("db down");
    expect(await cached("a")).toMatchObject({ ok: true });
  });
});
