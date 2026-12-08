import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  donor: { findMany: vi.fn() },
  payment: { findMany: vi.fn(), findFirst: vi.fn() },
  finixTransfer: { aggregate: vi.fn(), findMany: vi.fn() },
  finixFundingTransferAttempt: { findMany: vi.fn() },
  event: { findMany: vi.fn() },
  givingLink: { findMany: vi.fn() },
  finixPaymentInstrumentSnapshot: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/orgTimeZone", () => ({ getOrgTimeZone: vi.fn().mockResolvedValue("America/Chicago") }));
vi.mock("@/lib/auth/viewScope", () => ({ resolveViewScope: vi.fn().mockResolvedValue({ effective: { kind: "organization" } }) }));
vi.mock("@/lib/auth/viewAsAccess", () => ({ resolveViewAsAuth: vi.fn(async (a) => a) }));
vi.mock("@/lib/auth/pageAccess", async () => {
  const { hasPermission } = await import("@/lib/auth/permissions");
  return { hasPermissionAsViewed: vi.fn(async (a, p) => hasPermission(a, p)) };
});
const loaders = vi.hoisted(() => ({ subs: vi.fn(), pledges: vi.fn(), invoices: vi.fn(), cards: vi.fn() }));
vi.mock("@/lib/subscriptions/subscriptionAggregates", () => ({ loadSubscriptionCandidates: loaders.subs }));
vi.mock("@/lib/pledges/loadPledgesList", () => ({ loadPledgesList: loaders.pledges }));
vi.mock("@/lib/invoices/invoicesList", () => ({ loadInvoicesList: loaders.invoices, loadInvoiceSummaryCards: loaders.cards }));

import { RECORD_TOOLS, isRecordTool, runRecordTool } from "../recordTools";

const auth = (role: string) => ({ role, rawRole: role, userId: `${role}-1`, churchId: "church-A", permissionsJson: null }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  db.donor.findMany.mockResolvedValue([]);
  db.finixPaymentInstrumentSnapshot.findMany.mockResolvedValue([]);
  db.payment.findMany.mockResolvedValue([]);
  db.finixTransfer.aggregate.mockResolvedValue({ _count: { _all: 0 }, _sum: { amountCents: null } });
  db.finixTransfer.findMany.mockResolvedValue([]);
  db.finixFundingTransferAttempt.findMany.mockResolvedValue([]);
  loaders.subs.mockResolvedValue([]);
  loaders.pledges.mockResolvedValue([]);
  loaders.invoices.mockResolvedValue({ rows: [], totalCount: 0 });
  loaders.cards.mockResolvedValue({ outstandingCents: 0, pastDueCents: 0, draftCount: 0 });
});

describe("record lookups", () => {
  it("every offered lookup is routed, and none takes an organization from the model", () => {
    for (const tool of RECORD_TOOLS) {
      expect(isRecordTool(tool.name)).toBe(true);
      expect(JSON.stringify(tool.input_schema)).not.toMatch(/church|organization|merchant/i);
    }
  });

  it("payments are always limited to the signed-in organization, even if the model sends another", async () => {
    await runRecordTool(auth("owner"), "list_payments", { period: "all_time", churchId: "church-B" });
    const where = JSON.stringify(db.finixTransfer.findMany.mock.calls[0][0].where);
    expect(where).toContain("church-A");
    expect(where).not.toContain("church-B");
  });

  it("groups successful gifts by donor and giving link", async () => {
    db.finixTransfer.findMany.mockResolvedValue([
      { finixTransferId: "t1", amountCents: 1000, state: "SUCCEEDED" },
      { finixTransferId: "t2", amountCents: 500, state: "SUCCEEDED" },
    ]);
    db.payment.findMany.mockResolvedValue([
      { finixTransferId: "t1", donorId: "d1", givingLinkId: "g1", isAnonymous: false },
      { finixTransferId: "t2", donorId: "d1", givingLinkId: "g1", isAnonymous: false },
    ]);
    db.donor.findMany.mockResolvedValue([{ id: "d1", name: "Ann Lee" }]);
    db.givingLink.findMany.mockResolvedValue([{ id: "g1", publicTitle: "Fall Retreat" }]);
    const out = await runRecordTool(auth("owner"), "list_payments", { period: "last_month" });
    expect(out).toMatchObject({ successfulByDonorAndGivingLink: [{ donor: "Ann Lee", givingLink: "Fall Retreat", gifts: 2, amount: "$15.00" }] });
    expect(db.givingLink.findMany.mock.calls[0][0].where).toMatchObject({ churchId: "church-A" });
  });

  it("names a charge with no donor of its own from its saved card", async () => {
    db.finixTransfer.findMany.mockResolvedValue([{ finixTransferId: "t1", finixPaymentInstrumentId: "pi1", amountCents: 2472, state: "SUCCEEDED" }]);
    db.finixPaymentInstrumentSnapshot.findMany.mockResolvedValue([{ finixPaymentInstrumentId: "pi1", donorId: "d1" }]);
    db.donor.findMany.mockResolvedValue([{ id: "d1", name: "Ann Lee" }]);
    const out = await runRecordTool(auth("owner"), "list_payments", { period: "last_month" });
    expect(out).toMatchObject({ successfulByDonorAndGivingLink: [{ donor: "Ann Lee", givingLink: "No giving link", gifts: 1 }] });
  });

  it("a fundraiser with no payments of their own gets nothing, not everyone's", async () => {
    await runRecordTool(auth("fundraiser"), "list_payments", { period: "this_month" });
    expect(db.payment.findMany.mock.calls[0][0].where).toMatchObject({ churchId: "church-A", attributedUserId: "fundraiser-1" });
    expect(JSON.stringify(db.finixTransfer.findMany.mock.calls[0][0].where)).toContain("__no_match__");
  });

  it("a fundraiser's recurring gifts, pledges and invoices are their own", async () => {
    for (const tool of ["list_recurring", "list_pledges", "list_invoices"]) await runRecordTool(auth("fundraiser"), tool, { status: "all" });
    expect(loaders.subs).toHaveBeenCalledWith("church-A", { attributedUserId: "fundraiser-1" });
    expect(loaders.pledges).toHaveBeenCalledWith("church-A", { attributedUserId: "fundraiser-1" });
    expect(loaders.cards).toHaveBeenCalledWith("church-A", "fundraiser-1");
    for (const call of loaders.invoices.mock.calls) expect(call[1].scopedToUserId).toBe("fundraiser-1");
  });

  it("deposits are for owners and admins only", async () => {
    await expect(runRecordTool(auth("fundraiser"), "list_deposits", {})).rejects.toThrow("cannot see that");
    expect(db.finixFundingTransferAttempt.findMany).not.toHaveBeenCalled();
    await runRecordTool(auth("owner"), "list_deposits", {});
    expect(db.finixFundingTransferAttempt.findMany.mock.calls[0][0].where).toEqual({ churchId: "church-A" });
  });

  it("an area a partner hides stays hidden", async () => {
    await expect(runRecordTool(auth("owner"), "list_invoices", {}, ["/merchant/donors"])).rejects.toThrow("isn't available");
    expect(loaders.invoices).not.toHaveBeenCalled();
  });

  it("returns no contact details", async () => {
    loaders.subs.mockResolvedValue([
      { donorName: "Ann Lee", donorEmail: "ann@x.org", donorPhone: "555-0100", paymentMethod: { last4: "4242" }, amountCents: 2500, monthlyValueCents: 2500, billingInterval: "MONTHLY", displayStatus: "ACTIVE", nextBillingDate: null, lastFailure: null, canceledAt: null, requiresAttention: false },
    ]);
    const out = JSON.stringify(await runRecordTool(auth("owner"), "list_recurring", { status: "all" }));
    expect(out).toContain("Ann Lee");
    expect(out).not.toMatch(/ann@x\.org|555-0100|4242/);
  });
});
