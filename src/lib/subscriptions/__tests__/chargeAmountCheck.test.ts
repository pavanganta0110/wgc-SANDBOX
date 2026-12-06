import { describe, it, expect, vi, beforeEach } from "vitest";

const { findFirst, sendWgcAdminEmail } = vi.hoisted(() => ({ findFirst: vi.fn(), sendWgcAdminEmail: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { subscriptionAction: { findFirst }, church: { findUnique: vi.fn(async () => ({ name: "Test Org", primaryContactEmail: "org@example.com", finixMerchantId: "MU1" })) } } }));
vi.mock("@/lib/email", () => ({ sendWgcAdminEmail }));

import { alertIfRecurringAmountDiffers } from "../chargeAmountCheck";

const check = (chargedCents: number | null, amountCents: number | null = 2300) =>
  alertIfRecurringAmountDiffers({ churchId: "church-A", subscription: { id: "s1", finixSubscriptionId: "SUB1", amountCents }, finixTransferId: "TR1", chargedCents, chargedAt: new Date("2026-12-01T04:57:00Z") });

describe("alertIfRecurringAmountDiffers", () => {
  beforeEach(() => {
    findFirst.mockReset().mockResolvedValue(null);
    sendWgcAdminEmail.mockReset().mockResolvedValue(undefined);
  });

  it("alerts WGC staff when the charge is not what WGC shows", async () => {
    expect(await check(2472)).toBe(true);
    expect(sendWgcAdminEmail).toHaveBeenCalledWith(expect.objectContaining({ newStatus: "RECURRING_AMOUNT_MISMATCH" }));
    expect(sendWgcAdminEmail.mock.calls[0][0].whatHappened).toContain("charged $24.72");
    expect(sendWgcAdminEmail.mock.calls[0][0].whatHappened).toContain("WGC shows $23.00");
  });

  it("stays quiet when the amounts match or either is unknown", async () => {
    expect(await check(2300)).toBe(false);
    expect(await check(null)).toBe(false);
    expect(await check(2472, null)).toBe(false);
    expect(sendWgcAdminEmail).not.toHaveBeenCalled();
  });

  it("compares a charge made before a change with the amount in force then", async () => {
    findFirst.mockResolvedValue({ oldValue: { amountCents: 2472 } });
    expect(await check(2472)).toBe(false);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ completedAt: { gt: new Date("2026-12-01T04:57:00Z") } }) }));
  });

  it("never throws into the webhook", async () => {
    sendWgcAdminEmail.mockRejectedValue(new Error("email down"));
    await expect(check(2472)).resolves.toBe(false);
  });
});
