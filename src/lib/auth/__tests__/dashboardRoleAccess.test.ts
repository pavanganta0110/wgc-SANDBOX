import { describe, it, expect, vi, beforeEach } from "vitest";

/** Role and "view as" access rules for dashboard pages and read APIs. */

const db = vi.hoisted(() => {
  type Fn = ReturnType<typeof import("vitest").vi.fn>;
  const models = new Map<string, Record<string, Fn>>();
  const prisma = new Proxy({} as Record<string, Record<string, Fn>>, {
    get(_t, model: string) {
      if (!models.has(model)) {
        const fns: Record<string, Fn> = {};
        models.set(
          model,
          new Proxy(fns, {
            get(_f, op: string) {
              return (fns[op] ??= vi.fn());
            },
          })
        );
      }
      return models.get(model);
    },
  });
  return { prisma, models };
});
vi.mock("@/lib/prisma", () => ({ prisma: db.prisma }));

const scope = vi.hoisted(() => ({ resolveViewScope: vi.fn(), requireFullOrganizationContext: vi.fn() }));
vi.mock("@/lib/auth/viewScope", () => scope);
const session = vi.hoisted(() => ({ requireMerchantSession: vi.fn(), getSession: vi.fn() }));
vi.mock("@/lib/auth/requireMerchantSession", () => ({ requireMerchantSession: session.requireMerchantSession }));
vi.mock("@/lib/auth/session", () => ({ getSession: session.getSession }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({}),
  usePathname: () => "",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, has: () => false }), headers: async () => new Headers() }));
vi.mock("@/lib/dashboardAudit", () => ({ logDashboardAction: vi.fn() }));

const loaders = vi.hoisted(() => ({
  loadDonorSummary: vi.fn(),
  loadDonationTrend: vi.fn(),
  loadTopDonors: vi.fn(),
  loadDonorAnalyticsExtended: vi.fn(),
  loadDonorGrowth: vi.fn(),
  loadDonorPaymentMethodMix: vi.fn(),
  computeCampaignProgress: vi.fn(),
  loadRecurringDonorsAnalytics: vi.fn(),
  loadRecoveryAnalytics: vi.fn(),
}));
vi.mock("@/lib/donors/donorSummary", () => ({ loadDonorSummary: loaders.loadDonorSummary }));
vi.mock("@/lib/donors/donorAnalytics", () => ({ loadDonationTrend: loaders.loadDonationTrend, loadTopDonors: loaders.loadTopDonors }));
vi.mock("@/lib/donors/donorAnalyticsExtended", () => ({ loadDonorAnalyticsExtended: loaders.loadDonorAnalyticsExtended, loadDonorGrowth: loaders.loadDonorGrowth }));
vi.mock("@/lib/donors/donorBreakdowns", () => ({ loadDonorPaymentMethodMix: loaders.loadDonorPaymentMethodMix }));
vi.mock("@/lib/pledges/pledgeFulfillment", () => ({ computeCampaignProgress: loaders.computeCampaignProgress }));
vi.mock("@/lib/subscriptions/recurringDonorsAnalytics", () => ({ loadRecurringDonorsAnalytics: loaders.loadRecurringDonorsAnalytics }));
vi.mock("@/lib/subscriptions/recoveryAnalytics", () => ({ loadRecoveryAnalytics: loaders.loadRecoveryAnalytics }));
vi.mock("@/lib/organization/organizationProfileLoader", () => ({ loadOrganizationProfile: vi.fn(async () => null) }));
vi.mock("@/lib/email", () => ({ sendWgcEmail: vi.fn(), parseAdditionalRecipients: () => [] }));

import SetupLinksPage from "@/app/merchant/(dashboard)/subscriptions/setup-links/page";
import { GET as setupLinksGet } from "@/app/api/merchant/subscriptions/setup-links/route";
import CampaignsPage from "@/app/merchant/(dashboard)/giving-campaigns/page";
import CampaignPage from "@/app/merchant/(dashboard)/giving-campaigns/[id]/page";
import UnsubscribedPage from "@/app/merchant/(dashboard)/giving-campaigns/unsubscribed/page";
import { GET as campaignsGet } from "@/app/api/merchant/giving-campaigns/route";
import { GET as campaignGet } from "@/app/api/merchant/giving-campaigns/[id]/route";
import { GET as campaignExportGet } from "@/app/api/merchant/giving-campaigns/[id]/export/route";
import { GET as unsubscribedGet } from "@/app/api/merchant/giving-campaigns/unsubscribed/route";
import { GET as analyticsGet } from "@/app/api/merchant/donors/analytics/route";
import PledgeCampaignPage from "@/app/merchant/(dashboard)/pledge-campaigns/[campaignId]/page";
import { GET as pledgeCampaignGet } from "@/app/api/merchant/pledge-campaigns/[campaignId]/route";
import { GET as pledgeFulfillmentsGet } from "@/app/api/merchant/pledges/[pledgeId]/fulfillments/route";
import ClientsPage from "@/app/merchant/(dashboard)/clients/page";
import ClientPage from "@/app/merchant/(dashboard)/clients/[clientId]/page";
import EditClientPage from "@/app/merchant/(dashboard)/clients/[clientId]/edit/page";
import NewInvoicePage from "@/app/merchant/(dashboard)/invoices/new/page";
import { GET as clientsGet } from "@/app/api/merchant/clients/route";
import { GET as clientsExportGet } from "@/app/api/merchant/clients/export/route";
import { POST as clientCreatePost } from "@/app/api/merchant/clients/create/route";
import { POST as clientUpdatePost } from "@/app/api/merchant/clients/[clientId]/update/route";
import { POST as clientArchivePost } from "@/app/api/merchant/clients/[clientId]/archive/route";
import { POST as clientRestorePost } from "@/app/api/merchant/clients/[clientId]/restore/route";
import { POST as invoiceCreatePost } from "@/app/api/merchant/invoices/create/route";
import { GET as ordersGet } from "@/app/api/merchant/merchandise/orders/route";
import { GET as orderGet } from "@/app/api/merchant/merchandise/orders/[id]/route";
import RefundPage from "@/app/merchant/(dashboard)/transactions/refunds/[refundId]/page";
import RefundDrawer from "@/components/merchant/RefundDetailPanel";
import RefundsPage from "@/app/merchant/(dashboard)/transactions/refunds/page";
import BankReturnPage from "@/app/merchant/(dashboard)/transactions/bank-returns/[bankReturnId]/page";
import BankReturnsPage from "@/app/merchant/(dashboard)/transactions/bank-returns/page";
import RecoveryPage from "@/app/merchant/(dashboard)/recurring-giving/recovery/page";
import GeneralSettings from "@/app/merchant/(dashboard)/settings/general/page";
import GivingSettings from "@/app/merchant/(dashboard)/settings/giving/page";
import PaymentMethodSettings from "@/app/merchant/(dashboard)/settings/payment-methods/page";
import FeeSettings from "@/app/merchant/(dashboard)/settings/fees/page";
import ReceiptSettings from "@/app/merchant/(dashboard)/settings/receipts/page";
import StatementSettings from "@/app/merchant/(dashboard)/settings/annual-statements/page";
import NotificationSettings from "@/app/merchant/(dashboard)/settings/notifications/page";
import BrandingSettings from "@/app/merchant/(dashboard)/settings/branding/page";
import EmbedSettings from "@/app/merchant/(dashboard)/settings/embed/page";
import IntegrationSettings from "@/app/merchant/(dashboard)/settings/integrations/page";
import PlanningCenterSettings from "@/app/merchant/(dashboard)/settings/integrations/planning-center/page";
import PrintfulSettings from "@/app/merchant/(dashboard)/settings/integrations/printful/page";
import QuickBooksSettings from "@/app/merchant/(dashboard)/settings/integrations/quickbooks/page";
import SyncSettings from "@/app/merchant/(dashboard)/settings/sync/page";
import DataPrivacySettings from "@/app/merchant/(dashboard)/settings/data-privacy/page";
import AuditSettings from "@/app/merchant/(dashboard)/settings/audit/page";
import OrgOverview from "@/app/merchant/(dashboard)/organization/overview/page";
import OrgVerification from "@/app/merchant/(dashboard)/organization/verification/page";
import OrgBankAccount from "@/app/merchant/(dashboard)/organization/bank-account/page";
import OrgProcessing from "@/app/merchant/(dashboard)/organization/payment-processing/page";
import OrgDocuments from "@/app/merchant/(dashboard)/organization/documents/page";
import OrgContacts from "@/app/merchant/(dashboard)/organization/contacts/page";
import OrgActivity from "@/app/merchant/(dashboard)/organization/activity/page";
import { GET as orgBankGet } from "@/app/api/merchant/organization/bank-account/route";
import { GET as orgContactsGet } from "@/app/api/merchant/organization/contacts/route";
import { GET as orgDocumentsGet } from "@/app/api/merchant/organization/documents/route";
import { GET as statementSettingsGet } from "@/app/api/merchant/settings/annual-statements/route";

type Role = "owner" | "admin" | "fundraiser" | "viewer";

function signIn(role: Role) {
  session.requireMerchantSession.mockResolvedValue({ userId: "u1", email: "me@c.test", churchId: "c1", rawRole: role, role, isWgcAdmin: false, permissionsJson: null, authVersion: 1, authTime: 1 });
  session.getSession.mockResolvedValue({ userId: "u1", email: "me@c.test", churchId: "c1", role });
  scope.resolveViewScope.mockResolvedValue({
    effective: role === "owner" || role === "admin" ? { kind: "organization" } : { kind: "currentUser" },
    isViewingAsOther: false,
  });
}
function viewingAs(role: Role) {
  signIn("owner");
  scope.resolveViewScope.mockResolvedValue({ effective: { kind: "user", userId: "u2" }, isViewingAsOther: true });
  db.prisma.user.findFirst.mockResolvedValue({ role, permissionsJson: null });
}

/** [who is signed in, whose records they may see] */
const SCOPED = [
  ["a fundraiser's own login", () => signIn("fundraiser"), "u1"],
  ["an owner viewing as a fundraiser", () => viewingAs("fundraiser"), "u2"],
] as const;

const req = (url = "http://x/api") => new Request(url);
const post = (body: unknown) => new Request("http://x/api", { method: "POST", body: JSON.stringify(body) });
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
const search = (p: Record<string, string> = {}) => ({ searchParams: Promise.resolve(p) });
const whereOf = (fn: { mock: { calls: unknown[][] } }, call = 0) => JSON.stringify((fn.mock.calls[call]?.[0] as { where?: unknown } | undefined)?.where ?? null);

beforeEach(() => {
  vi.clearAllMocks();
  for (const model of db.models.values()) for (const fn of Object.values(model)) fn.mockReset();
  for (const model of ["subscriptionSetupLink", "givingCampaign", "givingCampaignRecipient", "emailOptOut", "pledge", "donor", "client", "invoice", "merchandiseOrder", "payment", "finixSubscription", "externalDonation", "finixPaymentInstrumentSnapshot", "finixRefundOrReversal", "bankReturn", "givingLink", "notificationPreference", "organizationContact", "merchantDocument", "pledgeCampaign", "user"]) {
    const m = db.prisma[model];
    m.findMany.mockResolvedValue([]);
    m.findFirst.mockResolvedValue(null);
    m.findUnique.mockResolvedValue(null);
    m.count.mockResolvedValue(0);
    m.groupBy.mockResolvedValue([]);
  }
  db.prisma.givingCampaign.findFirst.mockResolvedValue({ id: "gc1", name: "Appeal", channel: "EMAIL", status: "SENT" });
  db.prisma.pledgeCampaign.findFirst.mockResolvedValue({ id: "pc1", name: "Build", status: "ACTIVE" });
  db.prisma.payment.findMany.mockResolvedValue([{ id: "pay-own", finixTransferId: "t-own", donorId: "d-own" }]);
  loaders.computeCampaignProgress.mockResolvedValue({ totalRaisedCents: 0, totalPledgedCents: 0, totalFulfilledCents: 0, totalDirectDonationCents: 0, pledgeCount: 0, goalAmountCents: null, percentOfGoal: null });
  loaders.loadTopDonors.mockResolvedValue({ rows: [] });
  loaders.loadDonorAnalyticsExtended.mockResolvedValue({});
  loaders.loadRecurringDonorsAnalytics.mockResolvedValue({ summary: { pastDueRecurringDonors: 0 }, attentionList: [] });
  loaders.loadRecoveryAnalytics.mockResolvedValue({ recentAttempts: [] });
});

describe.each(SCOPED)("%s", (_who, arrange, ownerId) => {
  beforeEach(() => arrange());

  it("setup links: page and API list only links they created", async () => {
    await SetupLinksPage();
    expect((await setupLinksGet(req())).status).toBe(200);
    expect(db.prisma.subscriptionSetupLink.findMany).toHaveBeenCalledTimes(2);
    for (const call of [0, 1]) expect(whereOf(db.prisma.subscriptionSetupLink.findMany, call)).toContain(`"createdByUserId":"${ownerId}"`);
  });

  it("giving campaigns: no list, detail, unsubscribed list or export", async () => {
    await expect(CampaignsPage()).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
    await expect(CampaignPage(params({ id: "gc1" }))).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
    await expect(UnsubscribedPage()).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
    expect((await campaignsGet()).status).toBe(401);
    expect((await campaignGet(req(), params({ id: "gc1" }))).status).toBe(401);
    expect((await campaignExportGet(req(), params({ id: "gc1" }))).status).toBe(401);
    expect((await unsubscribedGet(req()))?.status).toBe(401);
    expect(db.prisma.givingCampaignRecipient.findMany).not.toHaveBeenCalled();
    expect(db.prisma.emailOptOut.findMany).not.toHaveBeenCalled();
  });

  it("donor analytics: refused, because the summary covers the whole organization", async () => {
    expect((await analyticsGet(req())).status).toBe(401);
    expect(loaders.loadDonorSummary).not.toHaveBeenCalled();
    expect(loaders.loadTopDonors).not.toHaveBeenCalled();
  });

  it("pledge campaign: page and API show only pledges attributed to them, and only their donors", async () => {
    await PledgeCampaignPage(params({ campaignId: "pc1" }));
    expect((await pledgeCampaignGet(req(), params({ campaignId: "pc1" }))).status).toBe(200);
    expect(db.prisma.pledge.findMany).toHaveBeenCalledTimes(2);
    for (const call of [0, 1]) expect(whereOf(db.prisma.pledge.findMany, call)).toContain(`"attributedUserId":"${ownerId}"`);
    expect(whereOf(db.prisma.donor.findMany)).toContain('"id":{"in":["d-own"]}');
  });

  it("pledge fulfillments: cannot look up the donor behind someone else's pledge", async () => {
    await pledgeFulfillmentsGet(req(), params({ pledgeId: "p9" }));
    expect(whereOf(db.prisma.pledge.findFirst)).toContain(`"attributedUserId":"${ownerId}"`);
  });

  it("clients: list page, search and export return only clients they created", async () => {
    await ClientsPage(search());
    expect(whereOf(db.prisma.client.count)).toContain(`"createdByUserId":"${ownerId}"`);
    expect(whereOf(db.prisma.client.findMany)).toContain(`"createdByUserId":"${ownerId}"`);
    db.prisma.client.findMany.mockClear();
    expect((await clientsGet(req("http://x/api?q=a"))).status).toBe(200);
    expect(whereOf(db.prisma.client.findMany)).toContain(`"createdByUserId":"${ownerId}"`);
    db.prisma.client.findMany.mockClear();
    const exported = await clientsExportGet(req());
    if (exported.status === 200) expect(whereOf(db.prisma.client.findMany)).toContain(`"createdByUserId":"${ownerId}"`);
    else expect(db.prisma.client.findMany).not.toHaveBeenCalled();
  });

  it("clients: detail, edit and invoice prefill cannot open another person's client", async () => {
    await expect(ClientPage(params({ clientId: "cl9" }))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(EditClientPage(params({ clientId: "cl9" }))).rejects.toThrow("NEXT_NOT_FOUND");
    await NewInvoicePage(search({ clientId: "cl9" }));
    expect(db.prisma.client.findFirst).toHaveBeenCalledTimes(3);
    for (const call of [0, 1, 2]) expect(whereOf(db.prisma.client.findFirst, call)).toContain(`"createdByUserId":"${ownerId}"`);
  });

  it("clients: starting an invoice from a donor outside their scope reveals nothing", async () => {
    db.prisma.donor.findFirst.mockResolvedValue({ id: "d-other", name: "Other Person", email: "o@x.test" });
    db.prisma.client.findFirst.mockResolvedValue({ id: "cl9", displayName: "Other Person" });
    await NewInvoicePage(search({ donorId: "d-other" }));
    expect(db.prisma.client.findFirst).not.toHaveBeenCalled();
    expect(db.prisma.client.create).not.toHaveBeenCalled();
  });

  it("merchandise orders: list and detail are limited to orders paid through their own activity", async () => {
    expect((await ordersGet(req())).status).toBe(200);
    expect(whereOf(db.prisma.merchandiseOrder.findMany)).toContain('"paymentId":{"in":["pay-own"]}');
    expect(db.prisma.payment.findMany.mock.calls[0][0].where).toEqual({ churchId: "c1", attributedUserId: ownerId });
    expect((await orderGet(req(), params({ id: "o9" }))).status).toBe(404);
    expect(whereOf(db.prisma.merchandiseOrder.findFirst)).toContain('"paymentId":{"in":["pay-own"]}');
  });

  it("refunds: the full page and the side drawer only find refunds of their own payments", async () => {
    await RefundPage(params({ refundId: "RV9" }));
    expect(whereOf(db.prisma.finixRefundOrReversal.findFirst)).toContain('"finixOriginalTransferId":{"in":["t-own"]}');
    db.prisma.finixRefundOrReversal.findFirst.mockClear();
    db.prisma.finixRefundOrReversal.aggregate.mockResolvedValue({ _count: { _all: 0 }, _sum: { amountCents: 0 } });
    const list = await RefundsPage(search({ id: "RV9" }));
    const drawer = findElement(list, RefundDrawer);
    expect(drawer).toBeTruthy();
    await RefundDrawer(drawer!.props as Parameters<typeof RefundDrawer>[0]);
    expect(whereOf(db.prisma.finixRefundOrReversal.findFirst)).toContain('"finixOriginalTransferId":{"in":["t-own"]}');
  });

  it("bank returns: neither the list nor a single return opens", async () => {
    await expect(BankReturnPage(params({ bankReturnId: "BR9" }))).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
    await expect(BankReturnsPage(search())).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
    expect(db.prisma.bankReturn.findFirst).not.toHaveBeenCalled();
    expect(db.prisma.bankReturn.findMany).not.toHaveBeenCalled();
  });

  it("recovery analytics: refused", async () => {
    await expect(RecoveryPage()).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
    expect(loaders.loadRecurringDonorsAnalytics).not.toHaveBeenCalled();
  });

  it.each([
    ["settings/general", GeneralSettings],
    ["settings/giving", GivingSettings],
    ["settings/payment-methods", PaymentMethodSettings],
    ["settings/fees", FeeSettings],
    ["settings/receipts", ReceiptSettings],
    ["settings/annual-statements", StatementSettings],
    ["settings/notifications", NotificationSettings],
    ["settings/branding", BrandingSettings],
    ["settings/embed", EmbedSettings],
    ["settings/integrations", IntegrationSettings],
    ["settings/integrations/planning-center", PlanningCenterSettings],
    ["settings/integrations/printful", PrintfulSettings],
    ["settings/integrations/quickbooks", QuickBooksSettings],
    ["settings/sync", SyncSettings],
    ["settings/data-privacy", DataPrivacySettings],
    ["settings/audit", AuditSettings],
    ["organization/overview", OrgOverview],
    ["organization/verification", OrgVerification],
    ["organization/bank-account", OrgBankAccount],
    ["organization/payment-processing", OrgProcessing],
    ["organization/documents", OrgDocuments],
    ["organization/contacts", OrgContacts],
    ["organization/activity", OrgActivity],
  ])("%s redirects to the dashboard", async (_name, Page) => {
    await expect((async () => (Page as () => unknown)())()).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
  });
});

describe("a fundraiser's own login: read APIs behind the Company and Settings pages", () => {
  it.each([
    ["organization/bank-account", orgBankGet],
    ["organization/contacts", orgContactsGet],
    ["organization/documents", orgDocumentsGet],
    ["settings/annual-statements", statementSettingsGet],
  ])("%s is refused", async (_name, handler) => {
    signIn("fundraiser");
    expect((await (handler as () => Promise<Response>)()).status).toBe(401);
  });
});

describe("a fundraiser's own login: client writes", () => {
  beforeEach(() => signIn("fundraiser"));

  it.each([
    ["update", clientUpdatePost],
    ["archive", clientArchivePost],
    ["restore", clientRestorePost],
  ])("cannot %s another person's client", async (_name, handler) => {
    const res = await handler(post({ clientType: "INDIVIDUAL", firstName: "A" }), params({ clientId: "cl9" }));
    expect(res.status).toBe(404);
    expect(whereOf(db.prisma.client.findFirst)).toContain('"createdByUserId":"u1"');
    expect(db.prisma.client.update).not.toHaveBeenCalled();
  });

  it("the duplicate warning never reveals another person's client", async () => {
    db.prisma.client.create.mockResolvedValue({ id: "new", displayName: "A" });
    await clientCreatePost(post({ clientType: "INDIVIDUAL", firstName: "A", email: "o@x.test" }));
    expect(whereOf(db.prisma.client.findMany)).toContain('"createdByUserId":"u1"');
  });

  it("cannot put another person's client on an invoice", async () => {
    const res = await invoiceCreatePost(post({ clientId: "cl9" }));
    expect(res.status).toBe(400);
    expect(whereOf(db.prisma.client.findFirst)).toContain('"createdByUserId":"u1"');
  });
});

describe("an owner still sees the whole organization", () => {
  beforeEach(() => signIn("owner"));

  it("lists are not narrowed to one person", async () => {
    await SetupLinksPage();
    await ClientsPage(search());
    await ordersGet(req());
    await PledgeCampaignPage(params({ campaignId: "pc1" }));
    expect(whereOf(db.prisma.subscriptionSetupLink.findMany)).toBe('{"churchId":"c1"}');
    expect(whereOf(db.prisma.client.count)).not.toContain("createdByUserId");
    expect(whereOf(db.prisma.merchandiseOrder.findMany)).toBe('{"churchId":"c1"}');
    expect(whereOf(db.prisma.pledge.findMany)).not.toContain("attributedUserId");
  });

  it("organization pages and APIs stay open", async () => {
    await CampaignPage(params({ id: "gc1" }));
    await UnsubscribedPage();
    await RecoveryPage();
    await GeneralSettings();
    await OrgVerification();
    await BankReturnPage(params({ bankReturnId: "BR9" }));
    expect((await campaignGet(req(), params({ id: "gc1" }))).status).toBe(200);
    expect((await analyticsGet(req())).status).toBe(200);
    expect((await orgContactsGet()).status).toBe(200);
    expect(loaders.loadDonorSummary.mock.calls[0][0]).toBe("c1");
  });
});

/** Walks an un-rendered server component tree for the first element of the given type. */
function findElement(node: unknown, type: unknown): { props: unknown } | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, type);
      if (found) return found;
    }
    return null;
  }
  if (!node || typeof node !== "object") return null;
  const el = node as { type?: unknown; props?: { children?: unknown } };
  if (el.type === type) return el as { props: unknown };
  return findElement(el.props?.children, type);
}
