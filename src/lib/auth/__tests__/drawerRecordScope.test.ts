import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRequire } from "node:module";
import type { ReactElement } from "react";

/** The payment and dispute side drawers (`?id=`) must follow the same record access rules as the full pages. */

type Row = Record<string, unknown>;

const db = vi.hoisted(() => {
  type Where = Record<string, unknown> | undefined;
  const tables: Record<string, Record<string, unknown>[]> = {};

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
        if (model === "$queryRaw") return vi.fn(async () => []);
        if (model === "$transaction") return vi.fn(async (arg: unknown) => (typeof arg === "function" ? (arg as (tx: unknown) => unknown)(prisma) : Promise.all(arg as unknown[])));
        const find = (args?: { where?: Where }) => (tables[model] ?? []).filter((r) => matches(r, args?.where));
        return {
          findMany: vi.fn(async (a) => find(a)),
          findFirst: vi.fn(async (a) => find(a)[0] ?? null),
          findUnique: vi.fn(async (a) => find(a)[0] ?? null),
          count: vi.fn(async (a) => find(a).length),
          groupBy: vi.fn(async () => []),
          updateMany: vi.fn(async () => ({ count: 1 })),
          upsert: vi.fn(async () => ({})),
          update: vi.fn(async () => ({})),
          create: vi.fn(async () => ({})),
        };
      },
    }
  );
  return { prisma, tables };
});
vi.mock("@/lib/prisma", () => ({ prisma: db.prisma }));

const view = vi.hoisted(() => ({ resolveViewScope: vi.fn(), requireFullOrganizationContext: vi.fn() }));
vi.mock("@/lib/auth/viewScope", () => view);
const session = vi.hoisted(() => ({ requireMerchantSession: vi.fn() }));
vi.mock("@/lib/auth/requireMerchantSession", () => session);
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/dashboardAudit", () => ({ logDashboardAction: vi.fn() }));
vi.mock("@/lib/auth/auditImpersonatedWrite", () => ({ auditImpersonatedWrite: vi.fn() }));
const finix = vi.hoisted(() => ({ createTransferReversal: vi.fn() }));
vi.mock("@/lib/finix/client", () => ({ finixClient: finix }));
const recon = vi.hoisted(() => ({ reconcilePendingTransfer: vi.fn(), reconcilePendingPayments: vi.fn() }));
vi.mock("@/lib/finix/sync/paymentReconciliation", () => recon);
vi.mock("@/lib/giving/fundPermissions", () => ({ allowedFundIdsFor: async () => null }));
vi.mock("@/lib/reporting/revenueBySource", () => ({
  getRevenueBySource: async () => ({ rows: [], totalCents: 0, totalCount: 0, sources: [] }),
  buildSourceClassifier: async () => () => "OTHER",
  SOURCE_KEYS: [],
  SOURCE_LABELS: { OTHER: "Other" },
}));

// The payments page reaches `after` through a runtime require, outside any request.
createRequire(import.meta.url)("next/server").after = () => {};

import PaymentsPage from "@/app/merchant/(dashboard)/transactions/payments/page";
import DisputesPage from "@/app/merchant/(dashboard)/disputes/page";
import GivingLinksPage from "@/app/merchant/(dashboard)/giving-links/page";
import GivingLinkPage from "@/app/merchant/(dashboard)/giving-links/[id]/page";
import DonationAttemptsTable from "@/components/merchant/DonationAttemptsTable";
import PaymentDetailPanel from "@/components/merchant/PaymentDetailPanel";
import DisputeDetailPanel from "@/components/merchant/DisputeDetailPanel";
import DisputePage from "@/app/merchant/(dashboard)/disputes/[disputeId]/page";
import { POST as refundPost } from "@/app/api/merchant/transactions/payments/[transferId]/refund/route";

type Role = "owner" | "admin" | "fundraiser" | "viewer";

function signIn(role: Role, permissionsJson: unknown = null) {
  session.requireMerchantSession.mockResolvedValue({
    userId: `${role}-1`,
    email: `${role}@example.org`,
    churchId: "church-a",
    rawRole: role,
    role,
    isWgcAdmin: false,
    permissionsJson,
    authVersion: 1,
    authTime: Math.floor(Date.now() / 1000),
  });
  const own = role === "fundraiser" || role === "viewer";
  view.resolveViewScope.mockResolvedValue({ effective: { kind: own ? "currentUser" : "organization" }, isViewingAsOther: false });
}

function viewAs(userId: string) {
  view.resolveViewScope.mockResolvedValue({ effective: { kind: "user", userId }, isViewingAsOther: true });
}

function seed() {
  for (const k of Object.keys(db.tables)) delete db.tables[k];
  const transfer = (id: string, state = "SUCCEEDED"): Row => ({
    id: `row-${id}`,
    finixTransferId: id,
    churchId: "church-a",
    finixPaymentInstrumentId: `pi-${id}`,
    amountCents: 5000,
    state,
    type: "DEBIT",
    subtype: null,
    createdAtFinix: new Date("2026-11-01T00:00:00Z"),
  });
  const payment = (id: string, owner: string | null): Row => ({
    id: `pay-${id}`,
    finixTransferId: id,
    churchId: "church-a",
    attributedUserId: owner,
    givingLinkId: "link-1",
    amountCents: 5000,
    status: "SUCCEEDED",
    createdAt: new Date("2026-11-01T00:00:00Z"),
  });
  db.tables.finixTransfer = [transfer("TRmine"), transfer("TRtheirs"), transfer("TRnobody")];
  db.tables.payment = [payment("TRmine", "fundraiser-1"), payment("TRtheirs", "fundraiser-2"), payment("TRnobody", null)];
  db.tables.finixPaymentInstrumentSnapshot = ["TRmine", "TRtheirs", "TRnobody"].map((id) => ({
    finixPaymentInstrumentId: `pi-${id}`,
    donorId: `donor-${id}`,
  }));
  db.tables.donor = ["TRmine", "TRtheirs", "TRnobody"].map((id) => ({ id: `donor-${id}`, name: "A Donor", email: `${id}@donor.example` }));
  db.tables.finixDispute = ["TRmine", "TRtheirs", "TRnobody"].map((id) => ({
    id: `row-DI${id}`,
    finixDisputeId: `DI${id}`,
    finixTransferId: id,
    churchId: "church-a",
    amountCents: 5000,
    reason: "FRAUD",
    createdAtFinix: new Date("2026-11-02T00:00:00Z"),
    evidence: [],
  }));
  db.tables.givingLink = [{ id: "link-1", churchId: "church-a", ownerUserId: "fundraiser-1", totalCollectedCents: 0, refundedCents: 0, returnedCents: 0, createdAt: new Date() }];
}

function findByName(node: unknown, name: string): ReactElement<any> | null {
  return findWhere(node, (t) => typeof t === "function" && t.name === name);
}

function findElement(node: unknown, type: unknown): ReactElement<any> | null {
  return findWhere(node, (t) => t === type);
}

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
  return findWhere(el.props.children, isMatch);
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

async function renderChild(tree: unknown, type: (props: any) => Promise<unknown>): Promise<{ tree: unknown; text: string }> {
  const el = findElement(tree, type);
  if (!el) throw new Error("component not rendered");
  const out = await type(el.props);
  return { tree: out, text: stringify(out) };
}

const search = (params: Record<string, string>) => Promise.resolve(params);

async function paymentsDrawer(id: string): Promise<string> {
  const page = await PaymentsPage({ searchParams: search({ id }) });
  return (await renderChild(page, PaymentDetailPanel)).text;
}

async function disputesDrawer(id: string): Promise<string> {
  const page = await DisputesPage({ searchParams: search({ id }) });
  return (await renderChild(page, DisputeDetailPanel)).text;
}

async function attemptsDrawer(id: string): Promise<string> {
  const page = await GivingLinksPage({ searchParams: search({ tab: "attempts", id }) });
  const table = await renderChild(page, DonationAttemptsTable);
  return (await renderChild(table.tree, PaymentDetailPanel)).text;
}

async function linkAttemptsDrawer(id: string): Promise<string> {
  const page = await GivingLinkPage({ params: Promise.resolve({ id: "link-1" }), searchParams: search({ tab: "attempts", id }) });
  const section = findByName(page, "LinkAttemptsSection")!;
  const rendered = await (section.type as (p: unknown) => Promise<unknown>)(section.props);
  const table = await renderChild(rendered, DonationAttemptsTable);
  return (await renderChild(table.tree, PaymentDetailPanel)).text;
}

beforeEach(() => {
  vi.clearAllMocks();
  seed();
});

const drawers = [
  { name: "payments page drawer", open: paymentsDrawer, record: (t: string) => t, missing: "This payment could not be found." },
  { name: "giving links attempts drawer", open: attemptsDrawer, record: (t: string) => t, missing: "This payment could not be found." },
  { name: "single giving link attempts drawer", open: linkAttemptsDrawer, record: (t: string) => t, missing: "This payment could not be found." },
  { name: "disputes page drawer", open: disputesDrawer, record: (t: string) => `DI${t}`, missing: "This dispute could not be found." },
];

describe.each(drawers)("$name", ({ open, record, missing }) => {
  it.each(["TRtheirs", "TRnobody"])("does not show a fundraiser the record behind %s", async (t) => {
    signIn("fundraiser");
    const text = await open(record(t));
    expect(text).toContain(missing);
    expect(text).not.toContain(`${t}@donor.example`);
  });

  it("shows a fundraiser their own record", async () => {
    signIn("fundraiser");
    expect(await open(record("TRmine"))).not.toContain(missing);
  });

  it.each(["TRmine", "TRtheirs", "TRnobody"])("shows an owner %s", async (t) => {
    signIn("owner");
    expect(await open(record(t))).not.toContain(missing);
  });

  it("narrows an owner viewing as a fundraiser to that fundraiser", async () => {
    signIn("owner");
    viewAs("fundraiser-1");
    expect(await open(record("TRtheirs"))).toContain(missing);
    expect(await open(record("TRnobody"))).toContain(missing);
    expect(await open(record("TRmine"))).not.toContain(missing);
  });

  it("shows nothing to a fundraiser with no payments of their own", async () => {
    signIn("fundraiser");
    db.tables.payment = db.tables.payment.filter((p) => p.attributedUserId !== "fundraiser-1");
    // The single-link page is still theirs; only the payments are not.
    expect(await open(record("TRtheirs"))).toContain(missing);
  });
});

describe("payment drawer side effects", () => {
  it("does not reconcile a pending payment the viewer cannot open", async () => {
    signIn("fundraiser");
    db.tables.finixTransfer[1].state = "PENDING";
    await paymentsDrawer("TRtheirs");
    expect(recon.reconcilePendingTransfer).not.toHaveBeenCalled();
  });
});

describe("full dispute page", () => {
  const open = (id: string) => DisputePage({ params: Promise.resolve({ disputeId: id }) });

  it("still sends a fundraiser away from a dispute that is not theirs, and opens their own", async () => {
    signIn("fundraiser");
    await expect(open("DITRtheirs")).rejects.toThrow("NEXT_REDIRECT /merchant/disputes");
    await expect(open("DITRmine")).resolves.toBeTruthy();
  });

  it("still opens any dispute for an owner", async () => {
    signIn("owner");
    await expect(open("DITRtheirs")).resolves.toBeTruthy();
  });
});

describe("refund action in the payment drawer", () => {
  const refund = (id: string) =>
    refundPost(new Request("http://localhost/refund", { method: "POST", body: "{}" }), { params: Promise.resolve({ transferId: id }) });

  beforeEach(() => {
    finix.createTransferReversal.mockResolvedValue({ id: "RV1", state: "PENDING" });
  });

  it.each(["TRtheirs", "TRnobody"])("refuses a fundraiser granted refunds on %s", async (id) => {
    signIn("fundraiser", { canIssueRefunds: true });
    expect((await refund(id)).status).toBe(404);
    expect(finix.createTransferReversal).not.toHaveBeenCalled();
  });

  it("allows a fundraiser granted refunds on their own payment", async () => {
    signIn("fundraiser", { canIssueRefunds: true });
    expect((await refund("TRmine")).status).toBe(200);
  });

  it("keeps an owner able to refund any payment, including while in their own view", async () => {
    signIn("owner");
    view.resolveViewScope.mockResolvedValue({ effective: { kind: "currentUser" }, isViewingAsOther: false });
    expect((await refund("TRtheirs")).status).toBe(200);
  });
});
