import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

/**
 * Real Finix transfer payloads carry the subscription id at tags.subscription_id and have no `subscription` field.
 * The webhook read only the latter, so recurring charges never became Payment records.
 */

const receipts = { sendDonationReceipt: vi.fn(), notifyMerchantOfNewDonation: vi.fn() };
vi.mock("@/lib/giving/generateReceipt", () => receipts);
const mockNotify = vi.fn();
vi.mock("@/lib/settings/notificationDispatch", () => ({ notifyEvent: (...a: unknown[]) => mockNotify(...a) }));
vi.mock("@/lib/events/emitEvent", () => ({ emitEvent: vi.fn() }));
vi.mock("@/lib/events/recurringPaymentEvents", () => ({ emitRecurringPaymentOutcomeEvent: vi.fn() }));
vi.mock("@/lib/subscriptions/recoveryAutomation", () => ({ triggerRecoveryOnPaymentFailure: vi.fn() }));
vi.mock("@/lib/integrations/quickbooks/sync", () => ({ syncPaymentToQuickBooks: vi.fn() }));
vi.mock("@/lib/integrations/planningcenter/syncTrigger", () => ({ triggerPlanningCenterSync: vi.fn(), triggerPlanningCenterSyncForTransfer: vi.fn() }));
vi.mock("@/lib/eventRegistration/paymentOutcome", () => ({ syncEventRegistrationWithPayment: vi.fn() }));
vi.mock("@/lib/finix/sync/syncPaymentInstruments", () => ({ syncPaymentInstrument: vi.fn() }));
vi.mock("@/lib/finix/sync/syncFees", () => ({ syncFeesForTransfer: vi.fn() }));
vi.mock("@/lib/giving/merchantRates", () => ({ getFeeRates: vi.fn(async () => undefined) }));

type Row = Record<string, unknown> & { id: string; status: string };
let payments: Row[] = [];
let priorTransferState: string | null = null;

const mockPrisma = {
  church: { findFirst: vi.fn(), findUnique: vi.fn() },
  finixTransfer: { findUnique: vi.fn(), upsert: vi.fn() },
  payment: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  finixSubscription: { findUnique: vi.fn() },
  finixPaymentInstrumentSnapshot: { findUnique: vi.fn() },
  finixFee: { findMany: vi.fn() },
  givingLink: { updateMany: vi.fn() },
};
vi.mock("@/lib/prisma", () => ({ prisma: Object.assign(mockPrisma, { $transaction: (work: (tx: unknown) => unknown) => work(mockPrisma) }) }));

const SUB = "subscription_abc";

function transfer(overrides: Record<string, unknown> = {}) {
  return {
    id: "TRrecurring1234",
    type: "DEBIT",
    subtype: "API",
    state: "SUCCEEDED",
    amount: 2500,
    currency: "USD",
    merchant: "MUx",
    source: "PIx",
    created_at: "2026-11-30T21:45:33.350Z",
    tags: { subscription_id: SUB },
    ...overrides,
  };
}

async function sync(data: Record<string, unknown>) {
  const { syncFinixDataFromWebhookEvent } = await import("../route");
  await syncFinixDataFromWebhookEvent("TRANSFER", "transfer.updated", data, "evt-1", new Date("2026-11-30T21:45:34Z"));
}

describe("recurring charge webhooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    payments = [];
    priorTransferState = null;
    mockPrisma.church.findFirst.mockResolvedValue({ id: "church-1" });
    mockPrisma.finixTransfer.findUnique.mockImplementation(async () => (priorTransferState ? { state: priorTransferState } : null));
    mockPrisma.finixSubscription.findUnique.mockResolvedValue({
      finixSubscriptionId: SUB, churchId: "church-1", givingLinkId: "link-1", donorId: "donor-1",
      donationAmountCents: 2500, donorCoversFee: false, attributedUserId: null, finixBuyerIdentityId: "IDx",
    });
    mockPrisma.finixPaymentInstrumentSnapshot.findUnique.mockResolvedValue(null);
    mockPrisma.finixFee.findMany.mockResolvedValue([]);
    // A copy, as a database read is: a later update must not change what the caller already read.
    mockPrisma.payment.findFirst.mockImplementation(async () => (payments[0] ? { ...payments[0] } : null));
    mockPrisma.payment.create.mockImplementation(async ({ data }: { data: Row }) => {
      payments.push({ ...data });
      return { ...data };
    });
    mockPrisma.payment.updateMany.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      payments.forEach((p) => Object.assign(p, data));
      return { count: payments.length };
    });
  });

  it("creates the Payment from tags.subscription_id, dated when Finix charged it, and sends the receipt", async () => {
    await sync(transfer());
    expect(mockPrisma.payment.create).toHaveBeenCalledTimes(1);
    expect(payments[0]).toMatchObject({
      id: "rec_TRrecurring1234", churchId: "church-1", donorId: "donor-1", givingLinkId: "link-1",
      finixSubscriptionId: SUB, amountCents: 2500, status: "SUCCEEDED",
      createdAt: new Date("2026-11-30T21:45:33.350Z"),
    });
    expect(mockPrisma.finixTransfer.upsert.mock.calls[0][0].create.finixSubscriptionId).toBe(SUB);
    // Receipts go out after the webhook has answered.
    await vi.waitFor(() => expect(receipts.sendDonationReceipt).toHaveBeenCalledTimes(1));
    expect(mockPrisma.givingLink.updateMany).toHaveBeenCalledTimes(1);
  });

  it("gives every charge the fund, fundraiser and named person saved on the subscription at signup", async () => {
    mockPrisma.finixSubscription.findUnique.mockResolvedValue({
      finixSubscriptionId: SUB, churchId: "church-1", givingLinkId: "link-1", donorId: "donor-1",
      donationAmountCents: 2500, donorCoversFee: false, finixBuyerIdentityId: "IDx",
      fundId: "fund-b", fundName: "Staff Member B", attributedUserId: "staff-b",
      studentId: "student-1", studentTermLabel: "Fall", studentGivenFor: null,
    });
    await sync(transfer());
    expect(payments[0]).toMatchObject({
      fundId: "fund-b", fundName: "Staff Member B", attributedUserId: "staff-b", givingLinkId: "link-1",
      studentId: "student-1", studentTermLabel: "Fall",
    });
  });

  it("does not create a second Payment or receipt on a repeat event", async () => {
    await sync(transfer());
    priorTransferState = "SUCCEEDED";
    await sync(transfer());
    expect(payments).toHaveLength(1);
    // Receipts go out after the webhook has answered.
    await vi.waitFor(() => expect(receipts.sendDonationReceipt).toHaveBeenCalledTimes(1));
  });

  it("applies SUCCEEDED when a concurrent PENDING event created the Payment first", async () => {
    mockPrisma.payment.create.mockImplementationOnce(async () => {
      payments.push({ id: "rec_TRrecurring1234", churchId: "church-1", donorId: "donor-1", status: "PENDING", finixSubscriptionId: SUB });
      throw new Prisma.PrismaClientKnownRequestError("duplicate", { code: "P2002", clientVersion: "test" });
    });
    await sync(transfer());
    expect(payments).toHaveLength(1);
    expect(payments[0].status).toBe("SUCCEEDED");
    // Receipts go out after the webhook has answered.
    await vi.waitFor(() => expect(receipts.sendDonationReceipt).toHaveBeenCalledTimes(1));
  });

  it("never moves a succeeded Payment back to PENDING", async () => {
    mockPrisma.payment.create.mockImplementationOnce(async () => {
      payments.push({ id: "rec_TRrecurring1234", churchId: "church-1", status: "SUCCEEDED", finixSubscriptionId: SUB });
      throw new Prisma.PrismaClientKnownRequestError("duplicate", { code: "P2002", clientVersion: "test" });
    });
    await sync(transfer({ state: "PENDING" }));
    expect(payments[0].status).toBe("SUCCEEDED");
  });

  it("fails the sync when the Payment cannot be written, so it is retried and replayed", async () => {
    mockPrisma.payment.create.mockRejectedValue(new Error("db down"));
    await expect(sync(transfer())).rejects.toThrow("db down");
  });

  it("never creates a Payment for a reversal that carries the subscription tag", async () => {
    mockPrisma.payment.findFirst.mockResolvedValue(null);
    Object.assign(mockPrisma, {
      finixRefundOrReversal: { upsert: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      invoicePayment: { findFirst: vi.fn().mockResolvedValue(null), findUnique: vi.fn().mockResolvedValue(null) },
    });
    await sync(transfer({ id: "TRrev", type: "REVERSAL", state: "PENDING" }));
    expect(mockPrisma.payment.create).not.toHaveBeenCalled();
  });

  it("tells the organization when a recurring charge fails", async () => {
    await sync(transfer({ state: "FAILED", failure_message: "Insufficient funds" }));
    expect(payments[0].status).toBe("FAILED");
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ eventKey: "SUBSCRIPTION_PAYMENT_FAILED" }));
    expect(receipts.sendDonationReceipt).not.toHaveBeenCalled();
  });

  it("ignores a subscription tag that is not one of our giving subscriptions", async () => {
    mockPrisma.finixSubscription.findUnique.mockResolvedValue(null);
    await sync(transfer({ state: "FAILED" }));
    expect(mockPrisma.payment.create).not.toHaveBeenCalled();
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it("counts one gift and sends one receipt when many events report the same success at once", async () => {
    payments.push({ id: "rec_TRrecurring1234", churchId: "church-1", status: "PENDING", finixSubscriptionId: SUB, givingLinkId: "link-1", amountCents: 2500 });
    // Compare-and-set, as the database does it.
    mockPrisma.payment.updateMany.mockImplementation(async ({ where, data }: { where: { status?: string }; data: Record<string, unknown> }) => {
      if (!data.status) return { count: 0 };
      const hits = payments.filter((p) => p.status === where.status);
      hits.forEach((p) => Object.assign(p, data));
      return { count: hits.length };
    });
    await Promise.all(Array.from({ length: 20 }, () => sync(transfer())));
    await vi.waitFor(() => expect(receipts.sendDonationReceipt).toHaveBeenCalled());
    expect(receipts.sendDonationReceipt).toHaveBeenCalledTimes(1);
    expect(mockPrisma.givingLink.updateMany).toHaveBeenCalledTimes(1);
  });
});
