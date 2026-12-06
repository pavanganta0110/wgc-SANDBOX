import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  chargeSnapshot: { findUnique: vi.fn() },
  finixSubscription: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  finixPaymentInstrumentSnapshot: { findUnique: vi.fn() },
  subscriptionConsent: { findFirst: vi.fn(), create: vi.fn() },
  subscriptionSetupLink: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
}));
const finix = vi.hoisted(() => ({ listSubscriptions: vi.fn(), createSubscription: vi.fn(), cancelSubscription: vi.fn(), getSubscription: vi.fn() }));
const mail = vi.hoisted(() => ({ sendWgcEmail: vi.fn(), sendWgcAdminEmail: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/finix/client", () => ({ finixClient: finix }));
vi.mock("@/lib/email", () => mail);

import { recoverStuckSetupLinks } from "../completeSetupLink";

const link = { id: "l1", churchId: "c1", donorEmail: "d@example.com", amountCents: 5000, billingInterval: "MONTHLY", startDate: new Date(), endDate: null, fundId: null, updateTargetFinixSubscriptionId: null, status: "COMPLETING", updatedAt: new Date(Date.now() - 2 * 3600_000) };
const snapshot = { kind: "SETUP_LINK", data: { finixMerchantId: "MU1", organizationName: "Org", organizationEmail: null, donorId: "d1", identityId: "ID1", instrumentId: "PI1", firstName: "A", lastName: "B", email: "d@example.com", ip: null, userAgent: null } };

describe("recoverStuckSetupLinks", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.subscriptionSetupLink.findMany.mockResolvedValue([link]);
    db.chargeSnapshot.findUnique.mockResolvedValue(snapshot);
    db.subscriptionSetupLink.updateMany.mockResolvedValue({ count: 1 });
  });

  it("records the subscription Finix has and never creates one", async () => {
    finix.listSubscriptions.mockResolvedValue({ _embedded: { subscriptions: [{ id: "S1", state: "ACTIVE", tags: { setupLinkId: "l1" } }] } });
    expect(await recoverStuckSetupLinks()).toMatchObject({ recovered: 1, flagged: 0 });
    expect(db.finixSubscription.create).toHaveBeenCalledTimes(1);
    expect(db.subscriptionConsent.create).toHaveBeenCalledTimes(1);
    expect(mail.sendWgcEmail).toHaveBeenCalledTimes(1);
    expect(finix.createSubscription).not.toHaveBeenCalled();
  });

  it("keeps the link held and tells a person when Finix shows nothing", async () => {
    finix.listSubscriptions.mockResolvedValue({ _embedded: { subscriptions: [] } });
    expect(await recoverStuckSetupLinks()).toMatchObject({ recovered: 0, flagged: 1 });
    expect(mail.sendWgcAdminEmail).toHaveBeenCalledTimes(1);
    expect(db.subscriptionSetupLink.update.mock.calls[0][0].data.status).toBeUndefined();
  });

  it("changes nothing when Finix cannot be read", async () => {
    finix.listSubscriptions.mockRejectedValue(new Error("down"));
    expect(await recoverStuckSetupLinks()).toMatchObject({ errors: 1, flagged: 0 });
    expect(db.subscriptionSetupLink.update).not.toHaveBeenCalled();
  });
});
