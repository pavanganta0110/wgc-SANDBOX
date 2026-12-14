import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  church: { findUnique: vi.fn() },
  wgcBillingAccount: { findUnique: vi.fn() },
  aiAddonSubscription: { upsert: vi.fn(), updateMany: vi.fn(), update: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn() },
  billingCharge: { findUnique: vi.fn(), create: vi.fn(), findFirst: vi.fn() },
}));
const finix = vi.hoisted(() => ({ createSubscription: vi.fn(), cancelSubscription: vi.fn(), listSubscriptions: vi.fn(), createBuyerIdentity: vi.fn(), createPaymentInstrument: vi.fn() }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/finix/client", () => ({ finixClient: finix }));
vi.mock("@/lib/billing/billingAudit", () => ({ logBillingAuditEvent: vi.fn() }));
vi.mock("@/lib/billing/paymentRouting", () => ({
  resolveProcessingMerchant: vi.fn(async () => ({ merchantId: "MU_wgc" })),
  buildTrustedFinixTags: () => ({ wgc_organization_id: "org_1", wgc_charge_type: "WGC_AI_ADDON_SUBSCRIPTION" }),
  buildIdempotencyKey: (...parts: string[]) => parts.join(":"),
}));

import { addOneMonth, addonGivesAccess, cancelAskAddon, saveAskAddonCard, subscribeToAskAddon } from "@/lib/billing/aiAddon";
import { handleAiAddonWebhookEvent } from "@/lib/billing/aiAddonWebhook";

const org = { organizationId: "org_1" };

beforeEach(() => {
  vi.resetAllMocks();
  db.church.findUnique.mockResolvedValue({ partnerId: null });
  db.wgcBillingAccount.findUnique.mockResolvedValue({ status: "ACTIVE", billingIdentityId: "ID1", billingPaymentInstrumentId: "PI1" });
  db.aiAddonSubscription.updateMany.mockResolvedValue({ count: 1 });
  finix.createSubscription.mockResolvedValue({ id: "sub_1", state: "ACTIVE" });
});

describe("adding Ask WGC", () => {
  it("charges $15 a month to the payment method on file", async () => {
    await subscribeToAskAddon(org);
    expect(finix.createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 1500, billing_interval: "MONTHLY", linked_to: "MU_wgc", buyer_details: { identity_id: "ID1", instrument_id: "PI1" } })
    );
    expect(db.aiAddonSubscription.update).toHaveBeenCalledWith({ where: org, data: { status: "ACTIVE", finixSubscriptionId: "sub_1" } });
  });

  it("never uses a WGC subscription card for a partner-billed organization, only the card it added", async () => {
    db.church.findUnique.mockResolvedValue({ partnerId: "partner_1" });
    // Even if a WGC billing account somehow exists, it is not charged for the add-on.
    db.aiAddonSubscription.findUnique.mockResolvedValue(null);
    await expect(subscribeToAskAddon(org)).rejects.toThrow(/Add a card first/);
    expect(finix.createSubscription).not.toHaveBeenCalled();
  });

  it("charges a partner-billed organization on its own added card", async () => {
    db.church.findUnique.mockResolvedValue({ partnerId: "partner_1" });
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "NOT_STARTED", billingIdentityId: "ID9", billingPaymentInstrumentId: "PI9" });
    await subscribeToAskAddon(org);
    expect(finix.createSubscription).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(finix.createSubscription.mock.calls[0])).toContain("PI9");
  });

  it("gives a first sign-up 7 free days, with no charge before they end", async () => {
    db.aiAddonSubscription.findUnique.mockResolvedValue(null);
    await subscribeToAskAddon(org);
    expect(finix.createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ subscription_details: { collection_method: "BILL_AUTOMATICALLY", trial_details: { interval_type: "DAY", interval_count: 7 } } })
    );
    const claim = db.aiAddonSubscription.updateMany.mock.calls[0][0].data.trialEndsAt as Date;
    expect(Math.round((claim.getTime() - Date.now()) / 86_400_000)).toBe(7);
  });

  it("gives no free days to an organization that subscribed before", async () => {
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "CANCELED", accessEndsAt: new Date(Date.now() - 1000), billingIdentityId: "ID1", billingPaymentInstrumentId: "PI1" });
    await subscribeToAskAddon(org);
    expect(finix.createSubscription.mock.calls[0][0].subscription_details).toEqual({ collection_method: "BILL_AUTOMATICALLY" });
    expect(db.aiAddonSubscription.updateMany.mock.calls[0][0].data.trialEndsAt).toBeNull();
  });

  it("needs a payment method on file", async () => {
    db.wgcBillingAccount.findUnique.mockResolvedValue(null);
    await expect(subscribeToAskAddon(org)).rejects.toThrow(/card/);
    expect(finix.createSubscription).not.toHaveBeenCalled();
  });

  it("does not charge again when it is already active", async () => {
    db.aiAddonSubscription.updateMany.mockResolvedValue({ count: 0 });
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "ACTIVE" });
    await subscribeToAskAddon(org);
    expect(finix.createSubscription).not.toHaveBeenCalled();
  });

  it("does not charge again while an earlier sign-up has no answer", async () => {
    db.aiAddonSubscription.updateMany.mockResolvedValue({ count: 0 });
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "INCOMPLETE", updatedAt: new Date(), pastFinixSubscriptionIds: [] });
    finix.listSubscriptions.mockResolvedValue({ _embedded: { subscriptions: [] } });
    await expect(subscribeToAskAddon(org)).rejects.toThrow(/confirming/);
    expect(finix.createSubscription).not.toHaveBeenCalled();
  });

  it("picks up a subscription Finix did create when the answer was lost", async () => {
    db.aiAddonSubscription.updateMany.mockResolvedValue({ count: 0 });
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "INCOMPLETE", updatedAt: new Date(), pastFinixSubscriptionIds: [] });
    finix.listSubscriptions.mockResolvedValue({
      _embedded: { subscriptions: [{ id: "sub_found", state: "ACTIVE", tags: { wgc_organization_id: "org_1", wgc_charge_type: "WGC_AI_ADDON_SUBSCRIPTION" } }] },
    });
    await subscribeToAskAddon(org);
    expect(db.aiAddonSubscription.update).toHaveBeenCalledWith({ where: org, data: { status: "ACTIVE", finixSubscriptionId: "sub_found" } });
    expect(finix.createSubscription).not.toHaveBeenCalled();
  });

  it("can be retried after a decline, but not after an unclear failure", async () => {
    finix.createSubscription.mockRejectedValue(Object.assign(new Error("declined"), { status: 402 }));
    await expect(subscribeToAskAddon(org)).rejects.toThrow(/nothing was charged/);
    expect(db.aiAddonSubscription.update).toHaveBeenCalledWith({ where: org, data: { status: "NOT_STARTED" } });

    db.aiAddonSubscription.update.mockClear();
    finix.createSubscription.mockRejectedValue(new Error("timeout"));
    await expect(subscribeToAskAddon(org)).rejects.toThrow(/confirming/);
    expect(db.aiAddonSubscription.update).not.toHaveBeenCalled();
  });
});

describe("adding a card for Ask WGC", () => {
  it("saves a tokenized card on the add-on's own row, without touching the WGC billing account", async () => {
    finix.createBuyerIdentity.mockResolvedValue({ id: "ID9" });
    finix.createPaymentInstrument.mockResolvedValue({ id: "PI9", brand: "VISA", last_four: "1111" });
    db.aiAddonSubscription.findUnique.mockResolvedValue(null);
    await saveAskAddonCard({ ...org, email: "o@x.test", token: "TK1" });
    expect(finix.createPaymentInstrument).toHaveBeenCalledWith({ identity: "ID9", token: "TK1", type: "TOKEN" });
    expect(db.aiAddonSubscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { billingIdentityId: "ID9", billingPaymentInstrumentId: "PI9", cardBrand: "VISA", cardLast4: "1111" } })
    );
    expect(finix.createSubscription).not.toHaveBeenCalled();
  });

  it("refuses while a sign-up is active or unanswered", async () => {
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "ACTIVE" });
    await expect(saveAskAddonCard({ ...org, token: "TK1" })).rejects.toThrow(/already set up/);
    expect(finix.createPaymentInstrument).not.toHaveBeenCalled();
  });

  it("charges the added card when the organization has none on its WGC subscription", async () => {
    db.wgcBillingAccount.findUnique.mockResolvedValue(null);
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "NOT_STARTED", billingIdentityId: "ID9", billingPaymentInstrumentId: "PI9" });
    await subscribeToAskAddon(org);
    expect(finix.createSubscription).toHaveBeenCalledWith(expect.objectContaining({ buyer_details: { identity_id: "ID9", instrument_id: "PI9" } }));
  });
});

describe("cancelling Ask WGC", () => {
  it("stops the charge at Finix, then turns it off", async () => {
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "ACTIVE", finixSubscriptionId: "sub_1" });
    await cancelAskAddon(org);
    expect(finix.cancelSubscription).toHaveBeenCalledWith("sub_1");
    expect(db.aiAddonSubscription.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "CANCELED" }) }));
  });

  it("keeps working until one month after the last successful charge", async () => {
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "ACTIVE", finixSubscriptionId: "sub_1" });
    db.billingCharge.findFirst.mockResolvedValue({ succeededAt: new Date("2026-12-14T18:00:00Z") });
    await cancelAskAddon(org);
    expect(db.aiAddonSubscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "CANCELED", accessEndsAt: new Date("2027-01-14T18:00:00Z") }) })
    );
  });

  it("cancelled during the free days with nothing paid, it works only to the end of the free days", async () => {
    const trialEndsAt = new Date(Date.now() + 3 * 86_400_000);
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "ACTIVE", finixSubscriptionId: "sub_1", trialEndsAt, lastChargeAt: null });
    db.billingCharge.findFirst.mockResolvedValue(null);
    await cancelAskAddon(org);
    expect(db.aiAddonSubscription.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "CANCELED", accessEndsAt: trialEndsAt }) }));
  });

  it("cannot be added again while the paid month is still running", async () => {
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "CANCELED", accessEndsAt: new Date(Date.now() + 86_400_000), billingIdentityId: "ID1", billingPaymentInstrumentId: "PI1" });
    await expect(subscribeToAskAddon(org)).rejects.toThrow(/already paid for until/);
    expect(finix.createSubscription).not.toHaveBeenCalled();
  });

  it("stays active if Finix could not cancel", async () => {
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "ACTIVE", finixSubscriptionId: "sub_1" });
    finix.cancelSubscription.mockRejectedValue(new Error("down"));
    await expect(cancelAskAddon(org)).rejects.toThrow("down");
    expect(db.aiAddonSubscription.update).not.toHaveBeenCalled();
  });
});

describe("one month later", () => {
  it("clamps to the end of a shorter month", () => {
    expect(addOneMonth(new Date("2027-01-31T12:00:00Z")).toISOString()).toBe("2027-02-28T12:00:00.000Z");
    expect(addOneMonth(new Date("2026-12-14T12:00:00Z")).toISOString()).toBe("2027-01-14T12:00:00.000Z");
  });
});

describe("access", () => {
  it("is on while paid or within the grace period, otherwise off", () => {
    const later = new Date(Date.now() + 1000);
    const earlier = new Date(Date.now() - 1000);
    expect(addonGivesAccess({ status: "ACTIVE", gracePeriodEndsAt: null })).toBe(true);
    expect(addonGivesAccess({ status: "PAST_DUE", gracePeriodEndsAt: later })).toBe(true);
    expect(addonGivesAccess({ status: "PAST_DUE", gracePeriodEndsAt: earlier })).toBe(false);
    expect(addonGivesAccess({ status: "CANCELED", gracePeriodEndsAt: null })).toBe(false);
    expect(addonGivesAccess({ status: "CANCELED", gracePeriodEndsAt: null, accessEndsAt: later })).toBe(true);
    expect(addonGivesAccess({ status: "CANCELED", gracePeriodEndsAt: null, accessEndsAt: earlier })).toBe(false);
    expect(addonGivesAccess({ status: "INCOMPLETE", gracePeriodEndsAt: null })).toBe(false);
    expect(addonGivesAccess(null)).toBe(false);
  });
});

describe("monthly charge webhooks", () => {
  const row = { id: "r1", organizationId: "org_1", status: "ACTIVE", finixSubscriptionId: "sub_1", monthlyAmountCents: 1500, currency: "USD" };
  const event = (state: string, subscription = "sub_1") => ({ id: "TR1", subscription, state, amount: 1500 });

  it("ignores charges that are not this add-on's", async () => {
    db.aiAddonSubscription.findFirst.mockResolvedValue(null);
    expect(await handleAiAddonWebhookEvent(event("SUCCEEDED", "other"))).toBe(false);
  });

  it("records a failed charge and starts the grace period", async () => {
    db.aiAddonSubscription.findFirst.mockResolvedValue(row);
    expect(await handleAiAddonWebhookEvent(event("FAILED"))).toBe(true);
    expect(db.billingCharge.create).toHaveBeenCalledWith({ data: expect.objectContaining({ status: "FAILED", amountCents: 1500 }) });
    expect(db.aiAddonSubscription.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: expect.objectContaining({ status: "PAST_DUE" }) });
  });

  it("does not switch a cancelled add-on back on", async () => {
    db.aiAddonSubscription.findFirst.mockResolvedValue({ ...row, status: "CANCELED" });
    await handleAiAddonWebhookEvent(event("SUCCEEDED"));
    expect(db.billingCharge.create).toHaveBeenCalled();
    expect(db.aiAddonSubscription.update).not.toHaveBeenCalled();
  });
});
