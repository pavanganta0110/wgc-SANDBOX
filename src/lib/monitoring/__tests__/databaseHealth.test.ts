import { describe, it, expect, vi, beforeEach } from "vitest";

const recordHealthEvent = vi.fn().mockResolvedValue({ eventId: "e1", wgcReference: "WGC-ABC123" });
vi.mock("../healthEvents", () => ({ recordHealthEvent: (...args: unknown[]) => recordHealthEvent(...args) }));

let registeredHandler: ((event: { message: string; target?: string }) => void) | undefined;
const mockPrisma = {
  $on: vi.fn((event: string, handler: (e: { message: string; target?: string }) => void) => {
    if (event === "error") registeredHandler = handler;
  }),
};
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

async function loadModule() {
  vi.resetModules();
  registeredHandler = undefined;
  return import("../databaseHealth");
}

beforeEach(() => vi.clearAllMocks());

describe("registerDatabaseHealthListener", () => {
  it("subscribes to Prisma's 'error' event exactly once, even if called twice", async () => {
    const { registerDatabaseHealthListener } = await loadModule();
    registerDatabaseHealthListener();
    registerDatabaseHealthListener();
    expect(mockPrisma.$on).toHaveBeenCalledTimes(1);
  });

  it("records a Supabase health event when Prisma emits a real error", async () => {
    const { registerDatabaseHealthListener } = await loadModule();
    registerDatabaseHealthListener();
    registeredHandler?.({ message: "Connection pool timeout", target: "findMany" });

    expect(recordHealthEvent).toHaveBeenCalledWith(
      expect.objectContaining({ service: "Supabase", status: "FAILED", severity: "ERROR", message: "Connection pool timeout" })
    );
  });

  it("never throws even if recordHealthEvent itself rejects — a monitoring failure must not crash the app", async () => {
    recordHealthEvent.mockRejectedValueOnce(new Error("write failed"));
    const { registerDatabaseHealthListener } = await loadModule();
    registerDatabaseHealthListener();
    expect(() => registeredHandler?.({ message: "some db error" })).not.toThrow();
  });

  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("does not record the monitoring tables' own errors, which would loop", async () => {
    const { registerDatabaseHealthListener } = await loadModule();
    registerDatabaseHealthListener();
    registeredHandler?.({ message: "Invalid `prisma.systemErrorGroup.upsert()` invocation: too many connections" });
    registeredHandler?.({ message: "Invalid `prisma.systemHealthEvent.create()` invocation" });
    expect(recordHealthEvent).not.toHaveBeenCalled();
  });

  it("caps how many errors are recorded in a minute", async () => {
    const { registerDatabaseHealthListener, MAX_RECORDED_PER_MINUTE } = await loadModule();
    registerDatabaseHealthListener();
    for (let i = 0; i < 100; i++) {
      registeredHandler?.({ message: "Connection pool timeout" });
      await flush();
    }
    expect(recordHealthEvent).toHaveBeenCalledTimes(MAX_RECORDED_PER_MINUTE);
  });

  it("stops writing for a while after a write fails", async () => {
    recordHealthEvent.mockResolvedValueOnce(null);
    const { registerDatabaseHealthListener } = await loadModule();
    registerDatabaseHealthListener();
    registeredHandler?.({ message: "too many connections" });
    await flush();
    registeredHandler?.({ message: "too many connections" });
    expect(recordHealthEvent).toHaveBeenCalledTimes(1);
  });
});
