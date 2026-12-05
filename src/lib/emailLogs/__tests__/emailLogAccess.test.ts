import { describe, it, expect, vi, beforeEach } from "vitest";

const prismaMock = vi.hoisted(() => ({
  user: { findFirst: vi.fn() },
  orgEmailLog: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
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

function ownView() {
  scope.resolveViewScope.mockResolvedValue({ effective: { kind: "organization" }, isViewingAsOther: false });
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
  prismaMock.orgEmailLog.findFirst.mockResolvedValue({
    id: "log-1",
    churchId: "c1",
    category: "DONATION_RECEIPT",
    relatedEntityType: "Payment",
    relatedEntityId: "someone-elses-payment",
  });
  ownView();
});

async function expectLockedOut() {
  expect((await list()).status).toBe(403);
  expect((await resend()).status).toBe(403);
  await expect(page()).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
  expect(prismaMock.orgEmailLog.findMany).not.toHaveBeenCalled();
  expect(prismaMock.orgEmailLog.count).not.toHaveBeenCalled();
  expect(prismaMock.orgEmailLog.findFirst).not.toHaveBeenCalled();
  expect(senders.sendDonationReceipt).not.toHaveBeenCalled();
}

describe("email logs: a fundraiser's own login", () => {
  it("cannot list, open the page, or resend", async () => {
    session.requireMerchantSession.mockResolvedValue(user("fundraiser"));
    await expectLockedOut();
  });

  it("still cannot with permission overrides, because the log cannot be narrowed to their own emails", async () => {
    session.requireMerchantSession.mockResolvedValue(user("fundraiser", { ...GRANTED, canViewAllTransactions: true }));
    await expectLockedOut();
  });

  it("neither can a viewer who was granted email logs but not the whole organization", async () => {
    session.requireMerchantSession.mockResolvedValue(user("viewer", GRANTED));
    await expectLockedOut();
  });

  it("neither can an admin restricted to their own transactions", async () => {
    session.requireMerchantSession.mockResolvedValue(user("admin", { canViewAllTransactions: false }));
    await expectLockedOut();
  });
});

describe("email logs: viewing the dashboard as a fundraiser", () => {
  it.each(["owner", "admin"])("an %s sees nothing and cannot resend", async (role) => {
    session.requireMerchantSession.mockResolvedValue(user(role, GRANTED));
    viewingAs("fundraiser");
    await expectLockedOut();
    expect(prismaMock.user.findFirst.mock.calls[0][0].where).toEqual({ id: "u2", churchId: "c1" });
  });

  it("an owner viewing as an admin can read but not resend, like that admin", async () => {
    session.requireMerchantSession.mockResolvedValue(user("owner"));
    viewingAs("admin");
    expect((await list()).status).toBe(200);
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
    expect(prismaMock.orgEmailLog.findMany.mock.calls[0][0].where.churchId).toBe("c1");
    expect((await resend()).status).toBe(200);
    expect(prismaMock.orgEmailLog.findFirst.mock.calls[0][0].where).toEqual({ id: "log-1", churchId: "c1" });
  });

  it("an admin reads by default and resends only when granted", async () => {
    expect(await resolveEmailLogAccess(user("admin"))).toEqual({ canView: true, canResend: false });
    expect(await resolveEmailLogAccess(user("admin", GRANTED))).toEqual({ canView: true, canResend: true });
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
