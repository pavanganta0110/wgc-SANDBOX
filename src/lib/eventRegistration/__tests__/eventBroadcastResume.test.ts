import { describe, it, expect, vi, beforeEach } from "vitest";

const { updateMany, send } = vi.hoisted(() => ({ updateMany: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { event: { updateMany } } }));
vi.mock("@/lib/eventRegistration/eventEmails", () => ({ sendEventBroadcast: send }));

import { claimAndSendBroadcast } from "@/lib/eventRegistration/eventBroadcast";

const released = () => updateMany.mock.calls.some((c) => c[0].data.reminderSentAt === null);

describe("claimAndSendBroadcast when a send does not finish", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    updateMany.mockResolvedValue({ count: 1 });
  });

  it("releases the claim when time ran out, so the rest are reached next time", async () => {
    send.mockResolvedValue({ recipients: 10, sent: 6, failed: 0, remaining: 4 });
    await claimAndSendBroadcast("c1", "e1", "reminder");
    expect(released()).toBe(true);
    expect(send.mock.calls[0][3]).toMatchObject({ skipAlreadySent: true, deadline: expect.any(Number) });
  });

  it("keeps the claim when everyone was tried", async () => {
    send.mockResolvedValue({ recipients: 10, sent: 9, failed: 1 });
    await claimAndSendBroadcast("c1", "e1", "reminder");
    expect(released()).toBe(false);
  });

  it("keeps the claim when everyone had already received it", async () => {
    send.mockResolvedValue({ recipients: 10, sent: 0, failed: 0 });
    await claimAndSendBroadcast("c1", "e1", "reminder");
    expect(released()).toBe(false);
  });

  it("sends to everyone on Send again", async () => {
    send.mockResolvedValue({ recipients: 1, sent: 1, failed: 0 });
    await claimAndSendBroadcast("c1", "e1", "reminder", { force: true });
    expect(send.mock.calls[0][3]).toMatchObject({ skipAlreadySent: false });
  });
});
