import { describe, it, expect, vi, beforeEach } from "vitest";

/** A redelivered event is only acknowledged once an earlier delivery actually finished it. */
vi.hoisted(() => {
  process.env.FINIX_WEBHOOK_BEARER_TOKEN = "hook-token";
});
vi.mock("next/headers", () => ({ headers: async () => new Headers({ authorization: "Bearer hook-token" }) }));
vi.mock("@/lib/billing/wgcSubscriptionWebhook", () => ({ handleWgcSubscriptionWebhookEvent: vi.fn(async () => true) }));

const mockPrisma = { finixWebhookEvent: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() } };
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

async function deliver() {
  const { POST } = await import("../route");
  return POST(new Request("http://localhost/api/webhooks/finix", { method: "POST", body: JSON.stringify({ id: "EV1", entity: "transfer", type: "updated", data: { id: "TR1" } }) }));
}
const saved = (processingStatus: string, ageMs: number) => ({ id: "row1", processingStatus, processedAt: null, createdAt: new Date(Date.now() - ageMs) });

describe("Finix redelivery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.finixWebhookEvent.update.mockResolvedValue({});
    mockPrisma.finixWebhookEvent.updateMany.mockResolvedValue({ count: 1 });
  });

  it("acknowledges a finished event without running it again", async () => {
    mockPrisma.finixWebhookEvent.findUnique.mockResolvedValue(saved("COMPLETED", 5000));
    const res = await deliver();
    expect(res.status).toBe(200);
    expect(mockPrisma.finixWebhookEvent.update).not.toHaveBeenCalled();
  });

  it.each([["ERROR", 1000], ["PENDING", 5 * 60_000]])("runs a %s event again", async (status, age) => {
    mockPrisma.finixWebhookEvent.findUnique.mockResolvedValue(saved(status as string, age as number));
    const res = await deliver();
    expect(res.status).toBe(200);
    expect(mockPrisma.finixWebhookEvent.create).not.toHaveBeenCalled();
    expect(mockPrisma.finixWebhookEvent.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ processingStatus: "COMPLETED" }) }));
  });

  it("asks Finix to retry while the first delivery is still running", async () => {
    mockPrisma.finixWebhookEvent.findUnique.mockResolvedValue(saved("PENDING", 1000));
    expect((await deliver()).status).toBe(409);
  });

  it("lets only one of two retries run it", async () => {
    mockPrisma.finixWebhookEvent.findUnique.mockResolvedValue(saved("ERROR", 1000));
    mockPrisma.finixWebhookEvent.updateMany.mockResolvedValue({ count: 0 });
    expect((await deliver()).status).toBe(409);
    expect(mockPrisma.finixWebhookEvent.update).not.toHaveBeenCalled();
  });
});
