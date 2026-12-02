import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Events for WGC's own billing (platform subscription, SMS add-on) returned early without leaving
 * PENDING. 35 of them piled up on live and kept the "Webhook Processing Degraded" incident open.
 */

let lastReqHeaders: Headers = new Headers();
vi.mock("next/headers", () => ({ headers: vi.fn(async () => lastReqHeaders) }));

const mockWgcHandler = vi.fn();
vi.mock("@/lib/billing/wgcSubscriptionWebhook", () => ({ handleWgcSubscriptionWebhookEvent: (...a: unknown[]) => mockWgcHandler(...a) }));
const mockSmsHandler = vi.fn();
vi.mock("@/lib/billing/smsAddonSubscriptionWebhook", () => ({ handleSmsAddonSubscriptionWebhookEvent: (...a: unknown[]) => mockSmsHandler(...a) }));

const mockPrisma = {
  finixWebhookEvent: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  finixTransfer: { upsert: vi.fn() },
  finixRawEventArchive: { upsert: vi.fn() },
};
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

async function deliver() {
  vi.resetModules();
  const { POST } = await import("../route");
  const auth = Buffer.from("testuser:testpass").toString("base64");
  const headers = new Headers({ authorization: `Basic ${auth}` });
  lastReqHeaders = headers;
  const body = {
    id: "evt-billing-1",
    entity: "TRANSFER",
    type: "updated",
    occurred_at: new Date().toISOString(),
    data: { id: "TRbilling", state: "SUCCEEDED", amount: 1000, tags: { subscription_id: "subscription_x" } },
  };
  return POST(new Request("http://x/api/webhooks/finix", { method: "POST", headers, body: JSON.stringify(body) }));
}

const completed = { where: { id: "webhook-event-1" }, data: { processedAt: expect.any(Date), processingStatus: "COMPLETED" } };

describe("WGC billing webhook events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("FINIX_WEBHOOK_BASIC_USERNAME", "testuser");
    vi.stubEnv("FINIX_WEBHOOK_BASIC_PASSWORD", "testpass");
    vi.stubEnv("FINIX_WEBHOOK_SECRET", "");
    vi.stubEnv("FINIX_WEBHOOK_SIGNING_KEY", "");
    vi.stubEnv("FINIX_WEBHOOK_BEARER_TOKEN", "");
    mockPrisma.finixWebhookEvent.findUnique.mockResolvedValue(null);
    mockPrisma.finixWebhookEvent.create.mockResolvedValue({ id: "webhook-event-1" });
    mockPrisma.finixWebhookEvent.update.mockResolvedValue({});
    mockWgcHandler.mockResolvedValue(false);
    mockSmsHandler.mockResolvedValue(false);
  });

  it("marks a platform subscription event COMPLETED", async () => {
    mockWgcHandler.mockResolvedValue(true);
    const res = await deliver();
    expect(res.status).toBe(200);
    expect(mockPrisma.finixWebhookEvent.update).toHaveBeenCalledWith(completed);
    expect(mockPrisma.finixTransfer.upsert).not.toHaveBeenCalled();
  });

  it("marks an SMS add-on billing event COMPLETED", async () => {
    mockSmsHandler.mockResolvedValue(true);
    const res = await deliver();
    expect(res.status).toBe(200);
    expect(mockPrisma.finixWebhookEvent.update).toHaveBeenCalledWith(completed);
    expect(mockPrisma.finixTransfer.upsert).not.toHaveBeenCalled();
  });

  it("still answers 200 and stays out of the giving sync if the status write fails", async () => {
    mockWgcHandler.mockResolvedValue(true);
    mockPrisma.finixWebhookEvent.update.mockRejectedValue(new Error("db down"));
    const res = await deliver();
    expect(res.status).toBe(200);
    expect(mockPrisma.finixTransfer.upsert).not.toHaveBeenCalled();
  });
});
