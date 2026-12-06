import { describe, it, expect, vi, beforeEach } from "vitest";

const prismaMock = vi.hoisted(() => ({
  user: { findFirst: vi.fn() },
  payment: { findMany: vi.fn() },
  externalDonation: { findMany: vi.fn() },
  subscriptionSetupLink: { findMany: vi.fn() },
  invoice: { findMany: vi.fn() },
  invoicePayment: { findMany: vi.fn() },
  merchandiseOrder: { findMany: vi.fn() },
  finixRefundOrReversal: { findMany: vi.fn() },
  finixSubscription: { findMany: vi.fn() },
  orgEmailLog: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
const scope = vi.hoisted(() => ({ resolveViewScope: vi.fn() }));
vi.mock("@/lib/auth/viewScope", () => scope);
const session = vi.hoisted(() => ({ requireMerchantSession: vi.fn() }));
vi.mock("@/lib/auth/requireMerchantSession", () => session);
const nav = vi.hoisted(() => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
}));
vi.mock("next/navigation", () => nav);

const senders = vi.hoisted(() => ({ sendDonationReceipt: vi.fn() }));
vi.mock("@/lib/giving/generateReceipt", () => senders);
vi.mock("@/lib/donations/sendExternalDonationReceiptEmail", () => ({ sendExternalDonationReceiptEmail: vi.fn() }));
vi.mock("@/lib/donors/generateStatement", () => ({ sendYearEndStatementEmail: vi.fn() }));
vi.mock("@/lib/invoices/invoiceEmails", () => ({ sendInvoiceEmail: vi.fn() }));
vi.mock("@/lib/invoices/invoicePublicToken", () => ({
  ensureInvoicePublicToken: vi.fn(),
  regenerateInvoicePublicToken: vi.fn(),
  InvoicePublicTokenAlreadyExistsError: class extends Error {},
}));
vi.mock("@/lib/email", () => ({ sendWgcEmail: vi.fn(), parseAdditionalRecipients: () => [] }));
vi.mock("@/lib/subscriptions/setupLinkToken", () => ({ generateSetupLinkToken: vi.fn() }));
vi.mock("@/lib/eventRegistration/eventEmails", () => ({ resendEventNotice: vi.fn(), sendRegistrationConfirmationEmail: vi.fn() }));

import { GET } from "@/app/api/merchant/email-logs/route";
import { POST } from "@/app/api/merchant/email-logs/[id]/resend/route";
import EmailLogsPage from "@/app/merchant/(dashboard)/email-logs/page";
import { resolveEmailLogAccess } from "../emailLogAccess";
import { visibleNavItems, type NavAccess } from "@/components/merchant/Sidebar";

function user(role: string, permissionsJson: Record<string, boolean> | null = null) {
  return { userId: "u1", email: "me@c.test", churchId: "c1", rawRole: role, role, isWgcAdmin: false, permissionsJson, authVersion: 1, authTime: 1 } as never;
}
const GRANTED = { canViewEmailLogs: true, canResendEmails: true };

function ownView(kind: "organization" | "currentUser" = "organization") {
  scope.resolveViewScope.mockResolvedValue({ effective: { kind }, isViewingAsOther: false });
}
function viewingAs(role: string, permissionsJson: Record<string, boolean> | null = null) {
  scope.resolveViewScope.mockResolvedValue({ effective: { kind: "user", userId: "u2" }, isViewingAsOther: true });
  prismaMock.user.findFirst.mockResolvedValue({ role, permissionsJson });
}

const list = () => GET(new Request("http://x/api/merchant/email-logs"));
const resend = () =>
  POST(new Request("http://x/api/merchant/email-logs/log-1/resend", { method: "POST", body: JSON.stringify({ additionalRecipients: "other@x.test" }) }), {
    params: Promise.resolve({ id: "log-1" }),
  });
const page = () => EmailLogsPage({ searchParams: Promise.resolve({}) });

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.orgEmailLog.findMany.mockResolvedValue([]);
  prismaMock.orgEmailLog.count.mockResolvedValue(0);
  prismaMock.$queryRaw.mockResolvedValue([{ donors: 0 }]);
  prismaMock.orgEmailLog.findFirst.mockResolvedValue({
    id: "log-1",
    churchId: "c1",
    category: "DONATION_RECEIPT",
    relatedEntityType: "Payment",
    relatedEntityId: "someone-elses-payment",
  });
  for (const m of ["payment", "externalDonation", "subscriptionSetupLink", "invoice", "invoicePayment", "merchandiseOrder", "finixRefundOrReversal", "finixSubscription"] as const) {
    prismaMock[m].findMany.mockResolvedValue([]);
  }
  ownView();
});

/** One record of each kind belonging to the scoped person. */
function ownRecords() {
  prismaMock.payment.findMany.mockResolvedValue([{ id: "pay-own", finixTransferId: "t-own" }]);
  prismaMock.externalDonation.findMany.mockResolvedValue([{ id: "ext-own" }]);
  prismaMock.subscriptionSetupLink.findMany.mockResolvedValue([{ id: "link-own" }]);
  prismaMock.invoice.findMany.mockResolvedValue([{ id: "inv-own" }]);
  prismaMock.invoicePayment.findMany.mockResolvedValue([{ id: "invpay-own" }]);
  prismaMock.merchandiseOrder.findMany.mockResolvedValue([{ id: "order-own" }]);
  prismaMock.finixRefundOrReversal.findMany.mockResolvedValue([{ finixReversalId: "RV-own" }]);
}
const listWhere = () => JSON.stringify(prismaMock.orgEmailLog.findMany.mock.calls[0][0].where);

async function expectLockedOut() {
  expect((await list()).status).toBe(403);
  expect((await resend()).status).toBe(403);
  await expect(page()).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
  expect(prismaMock.orgEmailLog.findMany).not.toHaveBeenCalled();
  expect(prismaMock.orgEmailLog.count).not.toHaveBeenCalled();
  expect(prismaMock.orgEmailLog.findFirst).not.toHaveBeenCalled();
  expect(senders.sendDonationReceipt).not.toHaveBeenCalled();
}

describe.each([
  ["a fundraiser's own login", () => session.requireMerchantSession.mockResolvedValue(user("fundraiser")), "u1"],
  [
    "an owner viewing as a fundraiser",
    () => {
      session.requireMerchantSession.mockResolvedValue(user("owner", GRANTED));
      viewingAs("fundraiser");
    },
    "u2",
  ],
] as const)("email logs: %s", (_who, arrange, ownerId) => {
  beforeEach(() => {
    arrange();
    ownRecords();
  });

  it("lists only emails about their own records, including on the page and in the totals", async () => {
    expect((await list()).status).toBe(200);
    await page();
    const calls = [...prismaMock.orgEmailLog.findMany.mock.calls, ...prismaMock.orgEmailLog.count.mock.calls];
    expect(calls).toHaveLength(8);
    for (const [args] of calls) {
      const where = JSON.stringify(args.where);
      expect(where).toContain('"churchId":"c1"');
      expect(where).toContain('{"category":"DONATION_RECEIPT","relatedEntityType":"Payment","relatedEntityId":{"in":["pay-own"]}}');
    }
    // The donors-reached count must not use the organization-wide database count.
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
    const where = listWhere();
    for (const id of ["ext-own", "link-own", "inv-own", "invpay-own", "order-own", "RV-own"]) expect(where).toContain(id);
    expect(where).not.toContain("ANNUAL_STATEMENT");
    expect(where).not.toContain("Settlement");
    expect(prismaMock.payment.findMany.mock.calls[0][0].where).toEqual({ churchId: "c1", attributedUserId: ownerId });
    for (const m of ["externalDonation", "subscriptionSetupLink", "invoice"] as const) {
      expect(prismaMock[m].findMany.mock.calls[0][0].where).toEqual({ churchId: "c1", createdByUserId: ownerId });
    }
  });

  it("a search or filter cannot widen the list", async () => {
    await GET(new Request("http://x/api/merchant/email-logs?search=a&category=ANNUAL_STATEMENT"));
    expect(listWhere()).toContain("pay-own");
    expect(listWhere()).toContain("recipientEmail");
  });

  it("shows nothing when they have no records", async () => {
    for (const m of ["payment", "externalDonation", "subscriptionSetupLink", "invoice", "invoicePayment", "merchandiseOrder", "finixRefundOrReversal"] as const) {
      prismaMock[m].findMany.mockResolvedValue([]);
    }
    await list();
    expect(listWhere()).toContain('"id":"__no_match__"');
  });

  it("resends only an email inside that list", async () => {
    prismaMock.orgEmailLog.findFirst.mockResolvedValue(null);
    expect((await resend()).status).toBe(404);
    expect(JSON.stringify(prismaMock.orgEmailLog.findFirst.mock.calls[0][0].where)).toContain('"in":["pay-own"]');
    expect(senders.sendDonationReceipt).not.toHaveBeenCalled();

    prismaMock.orgEmailLog.findFirst.mockResolvedValue({ id: "log-1", churchId: "c1", category: "DONATION_RECEIPT", relatedEntityType: "Payment", relatedEntityId: "pay-own" });
    expect((await resend()).status).toBe(200);
    expect(senders.sendDonationReceipt).toHaveBeenCalledTimes(1);
  });
});

describe("email logs: recurring confirmations", () => {
  it("shows them only for donors whose recurring gifts are all theirs", async () => {
    session.requireMerchantSession.mockResolvedValue(user("fundraiser"));
    prismaMock.finixSubscription.findMany.mockResolvedValueOnce([{ donorId: "d-only-mine" }, { donorId: "d-shared" }]).mockResolvedValueOnce([{ donorId: "d-shared" }]);
    await list();
    expect(listWhere()).toContain('{"category":"RECURRING_CONFIRMATION","donorId":{"in":["d-only-mine"]}}');
  });
});

describe("email logs: access can still be switched off", () => {
  it("a fundraiser whose email log permission was removed cannot list, open or resend", async () => {
    session.requireMerchantSession.mockResolvedValue(user("fundraiser", { canViewEmailLogs: false }));
    await expectLockedOut();
  });

  it("an owner viewing as that fundraiser cannot either", async () => {
    session.requireMerchantSession.mockResolvedValue(user("owner"));
    viewingAs("fundraiser", { canViewEmailLogs: false });
    await expectLockedOut();
  });

  it("a fundraiser can be allowed to view without resending", async () => {
    session.requireMerchantSession.mockResolvedValue(user("fundraiser", { canResendEmails: false }));
    expect((await list()).status).toBe(200);
    expect((await resend()).status).toBe(403);
  });

  it("a viewer has no access by default", async () => {
    session.requireMerchantSession.mockResolvedValue(user("viewer"));
    await expectLockedOut();
  });

  it.each([
    ["a viewer granted email logs", user("viewer", GRANTED)],
    ["an admin restricted to their own transactions", user("admin", { canViewAllTransactions: false })],
  ])("%s sees only their own records", async (_name, who) => {
    session.requireMerchantSession.mockResolvedValue(who);
    ownView("currentUser");
    ownRecords();
    expect((await list()).status).toBe(200);
    expect(listWhere()).toContain('"in":["pay-own"]');
    expect(prismaMock.payment.findMany.mock.calls[0][0].where).toEqual({ churchId: "c1", attributedUserId: "u1" });
  });

  it("someone limited to their own records cannot widen that by viewing as a teammate", async () => {
    session.requireMerchantSession.mockResolvedValue(user("admin", { canViewAllTransactions: false }));
    viewingAs("owner");
    await expectLockedOut();
  });
});

describe("email logs: viewing the dashboard as a teammate", () => {
  it("an owner viewing as an admin reads that admin's records and cannot resend, like that admin", async () => {
    session.requireMerchantSession.mockResolvedValue(user("owner"));
    viewingAs("admin");
    ownRecords();
    expect((await list()).status).toBe(200);
    expect(prismaMock.payment.findMany.mock.calls[0][0].where).toEqual({ churchId: "c1", attributedUserId: "u2" });
    expect((await resend()).status).toBe(403);
    expect(senders.sendDonationReceipt).not.toHaveBeenCalled();
  });

  it("viewing as someone never widens the viewer's own access", async () => {
    session.requireMerchantSession.mockResolvedValue(user("admin", { canViewEmailLogs: false }));
    viewingAs("owner");
    await expectLockedOut();
  });
});

describe("email logs: people who see the whole organization", () => {
  it("an owner lists and resends, scoped to their organization", async () => {
    session.requireMerchantSession.mockResolvedValue(user("owner"));
    expect((await list()).status).toBe(200);
    expect(prismaMock.orgEmailLog.findMany.mock.calls[0][0].where).toEqual({ churchId: "c1" });
    expect((await resend()).status).toBe(200);
    expect(prismaMock.orgEmailLog.findFirst.mock.calls[0][0].where).toEqual({ id: "log-1", churchId: "c1" });
    expect(prismaMock.payment.findMany).not.toHaveBeenCalled();
  });

  it("an admin reads by default and resends only when granted", async () => {
    expect(await resolveEmailLogAccess(user("admin"))).toEqual({ canView: true, canResend: false, ownerUserId: null });
    expect(await resolveEmailLogAccess(user("admin", GRANTED))).toEqual({ canView: true, canResend: true, ownerUserId: null });
  });
});

describe("email logs in the menu", () => {
  const access = (canViewEmailLogs: boolean) => ({ canViewEmailLogs }) as NavAccess;
  const hrefs = (a: NavAccess) => visibleNavItems("owner", { ...a, canViewEvents: true, canViewFundraisingCampaigns: true, canTakePayment: true, canViewFunds: true, canViewBillingPlan: true }).map((i) => i.href);

  it("is listed only for someone who may open it", () => {
    expect(hrefs(access(false))).not.toContain("/merchant/email-logs");
    expect(hrefs(access(true))).toContain("/merchant/email-logs");
  });
});
