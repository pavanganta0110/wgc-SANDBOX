import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRequire } from "node:module";
import type { ReactElement } from "react";

/** Integration status reads, pledge writes, "view as", giving-link attempts and the refund action. */

type Row = Record<string, unknown>;

const db = vi.hoisted(() => {
  type Where = Record<string, unknown> | undefined;
  const tables: Record<string, Record<string, unknown>[]> = {};
  const queries: { model: string; op: string; args: any }[] = [];

  function matches(row: Record<string, unknown>, where: Where): boolean {
    return Object.entries(where ?? {}).every(([key, cond]) => {
      if (cond === undefined) return true;
      const list = (Array.isArray(cond) ? cond : [cond]) as Where[];
      if (key === "AND") return list.every((w) => matches(row, w));
      if (key === "OR") return list.some((w) => matches(row, w));
      if (key === "NOT") return !list.some((w) => matches(row, w));
      const value = row[key] ?? null;
      if (cond === null || typeof cond !== "object" || cond instanceof Date) return value === cond;
      const op = cond as { in?: unknown[]; not?: unknown; contains?: string };
      if (op.in) return op.in.includes(value);
      if ("not" in op) return value !== op.not;
      if (op.contains !== undefined) return String(value ?? "").includes(op.contains);
      return true;
    });
  }

  const prisma = new Proxy(
    {},
    {
      get(_t, model: string) {
        const run = (op: string, args: any) => {
          queries.push({ model, op, args });
          return (tables[model] ?? []).filter((r) => matches(r, args?.where));
        };
        return {
          findMany: async (a: any) => run("findMany", a),
          findFirst: async (a: any) => run("findFirst", a)[0] ?? null,
          findUnique: async (a: any) => run("findUnique", a)[0] ?? null,
          count: async (a: any) => run("count", a).length,
          groupBy: async (a: any) => (run("groupBy", a), []),
          aggregate: async (a: any) => (run("aggregate", a), { _sum: {}, _count: {} }),
          create: async (a: any) => (run("create", a), { id: "new-1", ...a.data }),
          update: async (a: any) => (run("update", a), { id: a.where?.id }),
          upsert: async (a: any) => (run("upsert", a), {}),
        };
      },
    }
  );
  return { prisma, tables, queries };
});
vi.mock("@/lib/prisma", () => ({ prisma: db.prisma }));

const view = vi.hoisted(() => ({ resolveViewScope: vi.fn(), requireFullOrganizationContext: vi.fn() }));
vi.mock("@/lib/auth/viewScope", () => view);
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
vi.mock("@/lib/integrations/aplos/mappingService", () => ({ listFundMappingStatus: async () => [] }));
vi.mock("@/lib/integrations/aplos/syncEligibility", () => ({ computeSyncEligibility: async () => ({ eligible: false, reasons: [] }) }));
vi.mock("@/lib/integrations/planningcenter/config", () => ({ isPlanningCenterIntegrationConfigured: () => true, isPlanningCenterIntegrationEnabled: () => true }));
vi.mock("@/lib/integrations/printful/config", () => ({ getPrintfulMode: () => "test", isPrintfulIntegrationEnabled: () => true }));
vi.mock("@/lib/integrations/printful/service", () => ({ getOrCreateSettings: async () => ({ enabled: true }) }));
vi.mock("@/lib/integrations/quickbooks/config", () => ({ isQuickBooksIntegrationConfigured: () => true, isQuickBooksIntegrationEnabled: () => true }));
vi.mock("@/lib/pledges/pledgeFulfillment", () => ({ computePledgeFulfillment: vi.fn(), computeCampaignProgress: vi.fn(async () => ({})) }));
vi.mock("@/lib/finix/sync/paymentReconciliation", () => ({ reconcilePendingTransfer: vi.fn(), reconcilePendingPayments: vi.fn() }));
vi.mock("@/lib/finix/client", () => ({ finixClient: {} }));
vi.mock("@/lib/giving/fundPermissions", () => ({ allowedFundIdsFor: async () => null }));
vi.mock("@/lib/invoices/generateInvoicePdf", () => ({ generateInvoicePdf: async () => Buffer.from("pdf") }));
vi.mock("@/lib/invoices/invoiceSendValidation", () => ({ validateInvoiceForSend: vi.fn(async () => ({ ok: true })) }));
const invoiceLoaders = vi.hoisted(() => ({ loadInvoicesList: vi.fn(), loadInvoiceSummaryCards: vi.fn() }));
vi.mock("@/lib/invoices/invoicesList", () => invoiceLoaders);
vi.mock("@/lib/campaigns/campaignTotals", () => ({ getCampaignRaisedCents: async () => 0, getFundraiserLeaderboard: async () => [], getTeamLeaderboard: async () => [] }));
vi.mock("@/lib/settings/teamMemberDetail", () => ({
  loadTeamMemberSummary: async (_c: string, userId: string) => ({ userId, email: `${userId}@c.test`, role: "fundraiser" }),
  loadTeamMemberGivingLinks: async () => [],
  loadTeamMemberTransactions: async () => [],
  loadTeamMemberRecurring: async () => [],
}));
vi.mock("@/lib/exports/transactionReportData", () => ({
  buildTransactionReportData: vi.fn(async () => ({})),
  renderTransactionReportCsv: () => "csv",
  renderTransactionReportPdf: async () => Buffer.from("pdf"),
  resolveUserIdentity: async () => null,
}));

createRequire(import.meta.url)("next/server").after = () => {};

import { GET as aplosHistoryGet } from "@/app/api/merchant/settings/integrations/aplos/sync-history/route";
import { GET as aplosConfigGet } from "@/app/api/merchant/settings/integrations/aplos/configuration/route";
import { GET as planningCenterGet } from "@/app/api/merchant/settings/integrations/planning-center/route";
import { GET as printfulGet } from "@/app/api/merchant/settings/integrations/printful/route";
import { GET as quickbooksGet } from "@/app/api/merchant/settings/integrations/quickbooks/route";
import { GET as pledgesGet, POST as pledgePost } from "@/app/api/merchant/pledges/route";
import { GET as pledgeGet, DELETE as pledgeDelete } from "@/app/api/merchant/pledges/[pledgeId]/route";
import { POST as fulfillmentPost } from "@/app/api/merchant/pledges/[pledgeId]/fulfillments/route";
import PledgesPage from "@/app/merchant/(dashboard)/pledges/page";
import PledgeCampaignsPage from "@/app/merchant/(dashboard)/pledge-campaigns/page";
import { GET as bankReturnsExport } from "@/app/api/merchant/transactions/bank-returns/export/route";
import { GET as authorizationsExport } from "@/app/api/merchant/transactions/authorizations/export/route";
import AuthorizationsPage from "@/app/merchant/(dashboard)/transactions/authorizations/page";
import InvoicesPage from "@/app/merchant/(dashboard)/invoices/page";
import InvoicePage from "@/app/merchant/(dashboard)/invoices/[invoiceId]/page";
import EditInvoicePage from "@/app/merchant/(dashboard)/invoices/[invoiceId]/edit/page";
import NewInvoicePage from "@/app/merchant/(dashboard)/invoices/new/page";
import { GET as invoicesExport } from "@/app/api/merchant/invoices/export/route";
import { GET as invoicePdf } from "@/app/api/merchant/invoices/[invoiceId]/pdf/route";
import { GET as invoiceSendCheck } from "@/app/api/merchant/invoices/[invoiceId]/send-check/route";
import FundraisingCampaignsPage from "@/app/merchant/(dashboard)/campaigns/page";
import FundraisingCampaignPage from "@/app/merchant/(dashboard)/campaigns/[campaignId]/page";
import NewFundraisingCampaignPage from "@/app/merchant/(dashboard)/campaigns/new/page";
import { GET as campaignsGet } from "@/app/api/merchant/campaigns/route";
import { GET as campaignGet } from "@/app/api/merchant/campaigns/[campaignId]/route";
import { GET as campaignOverviewGet } from "@/app/api/merchant/campaigns/[campaignId]/overview/route";
import { GET as campaignLeaderboardGet } from "@/app/api/merchant/campaigns/[campaignId]/leaderboard/route";
import { GET as campaignTeamsGet } from "@/app/api/merchant/campaigns/[campaignId]/teams/route";
import { GET as campaignFundraisersGet } from "@/app/api/merchant/campaigns/[campaignId]/fundraisers/route";
import TeamSettingsPage from "@/app/merchant/(dashboard)/settings/team/page";
import TeamMemberPage from "@/app/merchant/(dashboard)/settings/team/[userId]/page";
import { GET as teamGet } from "@/app/api/merchant/settings/team/route";
import { GET as teamMetricsGet } from "@/app/api/merchant/settings/team/metrics/route";
import { GET as teamExportGet } from "@/app/api/merchant/settings/team/[userId]/export/route";
import ApiKeysPage from "@/app/merchant/(dashboard)/settings/developers/api-keys/page";
import WebhooksPage from "@/app/merchant/(dashboard)/settings/developers/webhooks/page";
import InvoicingSettingsPage from "@/app/merchant/(dashboard)/settings/invoicing/page";
import AplosSettingsPage from "@/app/merchant/(dashboard)/settings/integrations/aplos/page";
import GivingLinkPage from "@/app/merchant/(dashboard)/giving-links/[id]/page";
import DonationAttemptsTable from "@/components/merchant/DonationAttemptsTable";
import PaymentDetailPanel from "@/components/merchant/PaymentDetailPanel";
import PaymentPage from "@/app/merchant/(dashboard)/transactions/payments/[transferId]/page";
import IssueRefundButton from "@/components/merchant/IssueRefundButton";
import { GET as attemptsExport } from "@/app/api/merchant/giving-links/attempts/export/route";

type Role = "owner" | "admin" | "fundraiser" | "viewer";

function signIn(role: Role, permissionsJson: unknown = null) {
  const auth = { userId: `${role}-1`, email: `${role}@example.org`, churchId: "church-a", rawRole: role, role, isWgcAdmin: false, permissionsJson, authVersion: 1, authTime: Math.floor(Date.now() / 1000) };
  session.requireMerchantSession.mockResolvedValue(auth);
  session.getSession.mockResolvedValue(auth);
  const own = role === "fundraiser" || role === "viewer";
  view.resolveViewScope.mockResolvedValue({ effective: { kind: own ? "currentUser" : "organization" }, isViewingAsOther: false });
}
/** An owner viewing the dashboard as a teammate (seeded users: fundraiser-1, viewer-2, admin-2). */
function viewingAs(userId: string) {
  signIn("owner");
  view.resolveViewScope.mockResolvedValue({ effective: { kind: "user", userId }, isViewingAsOther: true });
}

function seed() {
  db.queries.length = 0;
  for (const k of Object.keys(db.tables)) delete db.tables[k];
  const at = new Date("2026-11-01T00:00:00Z");
  db.tables.user = (["owner-1", "fundraiser-1", "fundraiser-2", "viewer-2", "admin-2"] as const).map((id) => ({
    id,
    churchId: "church-a",
    email: `${id}@c.test`,
    role: id.split("-")[0],
    permissionsJson: null,
    createdAt: at,
    updatedAt: at,
    lastLoginAt: null,
    disabledAt: null,
  }));
  db.tables.church = [{ id: "church-a", name: "Org", primaryOwnerUserId: "owner-1", partnerId: null }];
  db.tables.donor = ["mine", "theirs"].map((k) => ({ id: `donor-${k}`, churchId: "church-a", archivedAt: null, name: k, email: `${k}@donor.example` }));
  const transfer = (id: string): Row => ({ id: `row-${id}`, finixTransferId: id, churchId: "church-a", amountCents: id === "TRmine" ? 1100 : 9900, state: "SUCCEEDED", type: "DEBIT", subtype: null, createdAtFinix: at });
  const payment = (id: string, owner: string, donor: string): Row => ({
    id: `pay-${id}`,
    finixTransferId: id,
    churchId: "church-a",
    attributedUserId: owner,
    donorId: donor,
    givingLinkId: "link-1",
    amountCents: id === "TRmine" ? 1100 : 9900,
    status: "SUCCEEDED",
    createdAt: at,
    updatedAt: at,
  });
  db.tables.finixTransfer = [transfer("TRmine"), transfer("TRtheirs")];
  db.tables.payment = [payment("TRmine", "fundraiser-1", "donor-mine"), payment("TRtheirs", "fundraiser-2", "donor-theirs")];
  db.tables.givingLink = [{ id: "link-1", churchId: "church-a", ownerUserId: "fundraiser-1", totalAttempts: 2, successfulDonations: 2, totalCollectedCents: 11000, refundedCents: 0, returnedCents: 0, createdAt: at, internalName: "Link", publicTitle: "Link" }];
  const pledge = (k: string, owner: string): Row => ({ id: `pledge-${k}`, churchId: "church-a", attributedUserId: owner, donorId: `donor-${k}`, status: "PROMISED", pledgeCampaignId: "pc-1" });
  db.tables.pledge = [pledge("mine", "fundraiser-1"), pledge("theirs", "fundraiser-2")];
  db.tables.pledgeCampaign = [{ id: "pc-1", churchId: "church-a", status: "ACTIVE", name: "Drive", unitAmountCents: null, createdAt: at }];
  db.tables.externalDonation = ["mine", "theirs"].map((k) => ({ id: `gift-${k}`, churchId: "church-a", donorId: `donor-${k}`, pledgeId: null, donationAmountCents: 100, createdByUserId: k === "mine" ? "fundraiser-1" : "fundraiser-2" }));
  const invoice = (k: string, owner: string): Row => ({ id: `inv-${k}`, churchId: "church-a", createdByUserId: owner, createdByEmail: `${owner}@c.test`, classification: "SERVICE", clientId: "cl-1", invoiceNumber: `N-${k}`, status: "DRAFT", totalCents: 1, amountPaidCents: 0, balanceCents: 1, refundedCents: 0, subtotalCents: 1, discountCents: 0, serviceFeeCents: 0, taxCents: 0, issueDate: at, dueDate: at, createdAt: at });
  db.tables.invoice = [invoice("mine", "fundraiser-1"), invoice("theirs", "fundraiser-2")];
  const campaign = (k: string, owner: string): Row => ({ id: `camp-${k}`, churchId: "church-a", createdByUserId: owner, archivedAt: null, name: `Campaign ${k}`, status: "ACTIVE", startDate: null, endDate: null, goalAmountCents: null, givingLinkId: null });
  db.tables.fundraisingCampaign = [campaign("mine", "fundraiser-1"), campaign("theirs", "fundraiser-2")];
  db.tables.aplosSyncRecord = [{ id: "sync-1", churchId: "church-a" }];
  invoiceLoaders.loadInvoicesList.mockResolvedValue({ rows: [], totalCount: 0 });
  invoiceLoaders.loadInvoiceSummaryCards.mockResolvedValue({});
}

const req = (url = "http://x/api") => new Request(url);
const post = (body: unknown) => new Request("http://x/api", { method: "POST", body: JSON.stringify(body) });
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
const search = (p: Record<string, string> = {}) => ({ searchParams: Promise.resolve(p) });
const writes = (model: string) => db.queries.filter((q) => q.model === model && (q.op === "create" || q.op === "update"));

function findWhere(node: unknown, isMatch: (type: unknown) => boolean): ReactElement<any> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findWhere(child, isMatch);
      if (hit) return hit;
    }
    return null;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const el = node as ReactElement<any>;
  if (isMatch(el.type)) return el;
  return findWhere(Object.values(el.props as Record<string, unknown>), isMatch);
}
/** Element trees carry back-references (owners, mocks), so skip anything already seen. */
function stringify(tree: unknown): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(tree, (key, value) => {
    if (key === "_owner" || key === "_store") return undefined;
    if (value && typeof value === "object") {
      if (seen.has(value)) return undefined;
      seen.add(value);
    }
    return value;
  });
}
const named = (name: string) => (t: unknown) => typeof t === "function" && (t as { name: string }).name === name;

beforeEach(() => {
  vi.clearAllMocks();
  seed();
});

describe.each([
  ["Aplos sync history", () => aplosHistoryGet(req())],
  ["Aplos configuration", () => aplosConfigGet()],
  ["Planning Center status", () => planningCenterGet()],
  ["Printful status", () => printfulGet()],
  ["QuickBooks status", () => quickbooksGet()],
] as const)("%s", (_name, call) => {
  it.each(["fundraiser", "viewer"] as const)("refuses a %s", async (role) => {
    signIn(role);
    expect((await call()).status).toBe(403);
  });
  it.each(["owner", "admin"] as const)("allows an %s", async (role) => {
    signIn(role);
    expect((await call()).status).toBe(200);
  });
  it("allows someone granted integration management", async () => {
    signIn("viewer", { canManageIntegrations: true });
    expect((await call()).status).toBe(200);
  });
  it("refuses an owner viewing as a fundraiser", async () => {
    viewingAs("fundraiser-1");
    expect((await call()).status).toBe(403);
  });
});

describe("recording a pledge", () => {
  const record = (donorId: string) => pledgePost(post({ pledgeCampaignId: "pc-1", donorId, pledgeAmountCents: 500 }));

  it("refuses a fundraiser naming a donor who is not theirs", async () => {
    signIn("fundraiser");
    expect((await record("donor-theirs")).status).toBe(404);
    expect(writes("pledge")).toHaveLength(0);
  });
  it("lets a fundraiser record one for their own donor", async () => {
    signIn("fundraiser");
    expect((await record("donor-mine")).status).toBe(200);
  });
  it("lets an owner pick any donor", async () => {
    signIn("owner");
    expect((await record("donor-theirs")).status).toBe(200);
  });
});

describe("linking a gift to a pledge", () => {
  const link = (pledgeId: string, externalDonationId: string) => fulfillmentPost(post({ externalDonationId }), params({ pledgeId }));

  it("refuses a fundraiser on a pledge that is not theirs", async () => {
    signIn("fundraiser");
    expect((await link("pledge-theirs", "gift-theirs")).status).toBe(404);
    expect(writes("externalDonation")).toHaveLength(0);
  });
  it("refuses a fundraiser linking another donor's gift to their own pledge", async () => {
    signIn("fundraiser");
    expect((await link("pledge-mine", "gift-theirs")).status).toBe(404);
    expect(writes("externalDonation")).toHaveLength(0);
  });
  it("lets a fundraiser link their donor's gift to their own pledge", async () => {
    signIn("fundraiser");
    expect((await link("pledge-mine", "gift-mine")).status).toBe(200);
  });
  it("lets an owner link on any pledge", async () => {
    signIn("owner");
    expect((await link("pledge-theirs", "gift-theirs")).status).toBe(200);
  });
  it("refuses a fundraiser granted cancellation on a pledge that is not theirs", async () => {
    signIn("fundraiser", { canCancelPledge: true });
    expect((await pledgeDelete(post({}), params({ pledgeId: "pledge-theirs" }))).status).toBe(404);
    expect(writes("pledge")).toHaveLength(0);
  });
});

describe("reading pledges while viewing as a teammate", () => {
  it("lists only that fundraiser's pledges", async () => {
    viewingAs("fundraiser-1");
    const body = await (await pledgesGet(req())).json();
    expect(JSON.stringify(body)).toContain("pledge-mine");
    expect(JSON.stringify(body)).not.toContain("pledge-theirs");
  });
  it("does not open someone else's pledge", async () => {
    viewingAs("fundraiser-1");
    expect((await pledgeGet(req(), params({ pledgeId: "pledge-theirs" }))).status).toBe(404);
  });
  it("follows the teammate's page access", async () => {
    viewingAs("viewer-2");
    await expect(PledgesPage(search() as never)).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
    await expect(PledgeCampaignsPage(search() as never)).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
    expect((await pledgesGet(req())).status).toBe(403);
  });
});

describe.each([
  ["bank returns export", () => bankReturnsExport(req())],
  ["authorizations export", () => authorizationsExport(req())],
  ["team list", () => teamGet()],
  ["team metrics", () => teamMetricsGet()],
  ["team member export", () => teamExportGet(req(), params({ userId: "fundraiser-2" }))],
  ["giving link attempts export", () => attemptsExport(req())],
] as const)("%s", (_name, call) => {
  it.each(["fundraiser-1", "viewer-2"])("is refused to an owner viewing as %s", async (who) => {
    viewingAs(who);
    expect([401, 403]).toContain((await call()).status);
  });
  it("still works for an owner in their own view", async () => {
    signIn("owner");
    expect((await call()).status).toBe(200);
  });
});

describe.each([
  ["authorizations", () => AuthorizationsPage(search() as never)],
  ["invoices", () => InvoicesPage(search() as never)],
  ["fundraising campaigns", () => FundraisingCampaignsPage()],
  ["new campaign", () => NewFundraisingCampaignPage()],
  ["team", () => TeamSettingsPage()],
  ["another member", () => TeamMemberPage({ ...params({ userId: "fundraiser-2" }), ...search() })],
  ["API keys", () => ApiKeysPage()],
  ["webhooks", () => WebhooksPage()],
  ["invoicing settings", () => InvoicingSettingsPage()],
  ["Aplos settings", () => AplosSettingsPage()],
] as const)("%s page while viewing as a teammate", (name, open) => {
  // Fundraisers may open invoices and campaigns; a default viewer may open none of these.
  it("sends the viewer away when the teammate could not open it", async () => {
    viewingAs("viewer-2");
    await expect(open()).rejects.toThrow("NEXT_REDIRECT");
  });
  it("still opens for an owner in their own view", async () => {
    signIn("owner");
    await expect(open()).resolves.toBeTruthy();
  });
  if (!["invoices", "fundraising campaigns"].includes(name)) {
    it("is also closed when viewing as a fundraiser", async () => {
      viewingAs("fundraiser-1");
      await expect(open()).rejects.toThrow("NEXT_REDIRECT");
    });
  }
});

describe("a teammate's own member page", () => {
  it("opens while viewing as them", async () => {
    viewingAs("fundraiser-1");
    await expect(TeamMemberPage({ ...params({ userId: "fundraiser-1" }), ...search() })).resolves.toBeTruthy();
  });
});

describe("invoices while viewing as a fundraiser", () => {
  it("lists and summarizes only theirs", async () => {
    viewingAs("fundraiser-1");
    await InvoicesPage(search() as never);
    expect(invoiceLoaders.loadInvoicesList.mock.calls[0][1].scopedToUserId).toBe("fundraiser-1");
    expect(invoiceLoaders.loadInvoiceSummaryCards.mock.calls[0][1]).toBe("fundraiser-1");
  });
  it("does not open or edit someone else's", async () => {
    viewingAs("fundraiser-1");
    await expect(InvoicePage(params({ invoiceId: "inv-theirs" }))).rejects.toThrow("NEXT_REDIRECT /merchant/invoices");
    await expect(EditInvoicePage(params({ invoiceId: "inv-theirs" }))).rejects.toThrow("NEXT_REDIRECT");
    await expect(InvoicePage(params({ invoiceId: "inv-mine" }))).resolves.toBeTruthy();
  });
  it("exports only theirs", async () => {
    viewingAs("fundraiser-1");
    signInExport();
    await invoicesExport(req());
    const q = db.queries.find((x) => x.model === "invoice" && x.op === "findMany");
    expect(q?.args.where.createdByUserId).toBe("fundraiser-1");
  });
  it("does not serve someone else's PDF or send check", async () => {
    viewingAs("fundraiser-1");
    expect((await invoicePdf(req(), params({ invoiceId: "inv-theirs" }))).status).toBe(403);
    expect((await invoiceSendCheck(req(), params({ invoiceId: "inv-theirs" }))).status).toBe(403);
    expect((await invoicePdf(req(), params({ invoiceId: "inv-mine" }))).status).toBe(200);
  });
  it("a fundraiser's own login cannot run a send check on someone else's", async () => {
    signIn("fundraiser");
    expect((await invoiceSendCheck(req(), params({ invoiceId: "inv-theirs" }))).status).toBe(403);
  });
  it("a viewer teammate cannot reach the new invoice page or the export", async () => {
    viewingAs("viewer-2");
    await expect(NewInvoicePage(search() as never)).rejects.toThrow("NEXT_REDIRECT");
    expect((await invoicesExport(req())).status).toBe(403);
  });
});
/** Fundraisers have no export permission by default; give the viewed one the grant. */
function signInExport() {
  db.tables.user.find((u) => u.id === "fundraiser-1")!.permissionsJson = { canExportInvoices: true };
}

describe("fundraising campaigns while viewing as a fundraiser", () => {
  const reads = [
    ["detail", campaignGet],
    ["overview", campaignOverviewGet],
    ["leaderboard", campaignLeaderboardGet],
    ["teams", campaignTeamsGet],
    ["fundraisers", campaignFundraisersGet],
  ] as const;

  it("lists only the campaigns they can see", async () => {
    viewingAs("fundraiser-1");
    const body = JSON.stringify(await (await campaignsGet(req())).json());
    expect(body).toContain("camp-mine");
    expect(body).not.toContain("camp-theirs");
    const page = stringify(await FundraisingCampaignsPage());
    expect(page).toContain("Campaign mine");
    expect(page).not.toContain("Campaign theirs");
  });
  it.each(reads)("does not serve another campaign's %s", async (_n, GET) => {
    viewingAs("fundraiser-1");
    // Roster reads need roster management, which this teammate does not have by default.
    expect([403, 404]).toContain((await GET(req(), params({ campaignId: "camp-theirs" }))).status);
  });
  it("does not open another campaign's page", async () => {
    viewingAs("fundraiser-1");
    await expect(FundraisingCampaignPage(params({ campaignId: "camp-theirs" }))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(FundraisingCampaignPage(params({ campaignId: "camp-mine" }))).resolves.toBeTruthy();
  });
  it.each(reads)("refuses the %s read for a teammate without campaign access", async (_n, GET) => {
    viewingAs("viewer-2");
    expect((await GET(req(), params({ campaignId: "camp-mine" }))).status).toBe(403);
  });
});

describe("giving link attempts tab", () => {
  async function section() {
    const page = await GivingLinkPage({ ...params({ id: "link-1" }), ...search({ tab: "attempts" }) });
    const el = findWhere(page, named("LinkAttemptsSection"))!;
    const tree = await (el.type as (p: unknown) => Promise<unknown>)(el.props);
    const table = findWhere(tree, (t) => t === DonationAttemptsTable)!;
    const rows = await DonationAttemptsTable(table.props);
    const metric = (label: string) => findAll(tree).find((m) => m.label === label)?.value;
    return { metric, rows: stringify(rows) };
  }
  function findAll(node: unknown, out: any[] = []): any[] {
    if (Array.isArray(node)) node.forEach((n) => findAll(n, out));
    else if (node && typeof node === "object" && "props" in node) {
      const props = (node as ReactElement<any>).props;
      if (props.label) out.push(props);
      findAll(props.children, out);
    }
    return out;
  }

  it.each([
    ["a fundraiser", () => signIn("fundraiser")],
    ["an owner viewing as that fundraiser", () => viewingAs("fundraiser-1")],
  ] as const)("shows %s only their own attempts and totals", async (_n, who) => {
    who();
    const s = await section();
    expect(s.rows).toContain("TRmine");
    expect(s.rows).not.toContain("TRtheirs");
    expect(s.metric("Total Attempts")).toBe("1");
    expect(s.metric("Successful Donations")).toBe("1");
    expect(s.metric("Gross Collected")).toBe("$11.00");
    expect(s.metric("Net Collected")).toBe("$11.00");
    expect(s.metric("Conversion Rate")).toBe("100.0%");
  });
  it("keeps the whole link for an owner", async () => {
    signIn("owner");
    const s = await section();
    expect(s.rows).toContain("TRtheirs");
    expect(s.metric("Total Attempts")).toBe("2");
    expect(s.metric("Gross Collected")).toBe("$110.00");
  });
});

describe("refund button", () => {
  const drawer = async (id: string) => findWhere(await PaymentDetailPanel({ transferId: id, churchId: "church-a", scope: { churchId: "church-a" } }), (t) => t === IssueRefundButton);
  const fullPage = async (id: string) => findWhere(await PaymentPage(params({ transferId: id })), (t) => t === IssueRefundButton);

  describe.each([
    ["payment drawer", drawer],
    ["payment page", fullPage],
  ] as const)("%s", (_n, open) => {
    it("is shown to an owner", async () => {
      signIn("owner");
      expect(await open("TRtheirs")).not.toBeNull();
    });
    it.each(["admin", "fundraiser"] as const)("is hidden from a %s without refund permission", async (role) => {
      signIn(role);
      expect(await open("TRmine")).toBeNull();
    });
    it("is hidden while viewing as a teammate", async () => {
      viewingAs("fundraiser-1");
      expect(await open("TRmine")).toBeNull();
    });
  });
  it("is shown to a fundraiser granted refunds only on their own payment", async () => {
    signIn("fundraiser", { canIssueRefunds: true });
    expect(await drawer("TRmine")).not.toBeNull();
    expect(await drawer("TRtheirs")).toBeNull();
  });
});
