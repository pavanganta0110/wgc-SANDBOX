import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactElement } from "react";

/** Events pages and read APIs while "viewing as" a teammate. */

const db = vi.hoisted(() => {
  const users = [
    { id: "fundraiser-1", churchId: "church-a", role: "fundraiser", permissionsJson: null },
    { id: "viewer-2", churchId: "church-a", role: "viewer", permissionsJson: null },
  ];
  const event = { id: "ev-1", churchId: "church-a", name: "Gala", slug: "gala", givingLinkId: null, startsAt: new Date("2026-11-01"), timezone: "UTC", status: "ACTIVE", customFieldsJson: null };
  const prisma = new Proxy(
    {},
    {
      get(_t, model: string) {
        const rows = (args: any) =>
          model === "user" ? users.filter((u) => !args?.where?.id || u.id === args.where.id) : model === "event" ? [event] : [];
        return {
          findMany: async (a: any) => rows(a),
          findFirst: async (a: any) => rows(a)[0] ?? null,
          findUnique: async (a: any) => rows(a)[0] ?? null,
        };
      },
    }
  );
  return { prisma };
});
vi.mock("@/lib/prisma", () => ({ prisma: db.prisma }));

const view = vi.hoisted(() => ({ resolveViewScope: vi.fn() }));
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
  useRouter: () => ({}),
}));
vi.mock("@/lib/dashboardAudit", () => ({ logDashboardAction: vi.fn() }));
vi.mock("@/lib/eventRegistration/eventStats", () => ({ loadEventStats: async () => new Map() }));
vi.mock("@/lib/eventRegistration/organizationBrand", () => ({ loadOrganizationBrand: async () => ({}) }));
vi.mock("@/lib/eventRegistration/eventGivingLink", () => ({ listMonthlyGiftLinkOptions: async () => [] }));
vi.mock("@/lib/eventRegistration/eventCsv", () => ({ buildEventCsv: () => "csv" }));
vi.mock("@/lib/giving/campaignAudience", () => ({ isAudienceSource: () => true, resolveCampaignAudience: async () => ({ ok: true, recipients: [] }) }));

import { guardEventsRoute } from "@/lib/eventRegistration/merchantGuard";
import { GET as exportGet } from "@/app/api/merchant/events/[eventId]/export/route";
import { GET as giftLinksGet } from "@/app/api/merchant/events/monthly-gift-links/route";
import { POST as audiencePost } from "@/app/api/merchant/giving-campaigns/audience/route";
import EventsPage from "@/app/merchant/(dashboard)/events/page";
import NewEventPage from "@/app/merchant/(dashboard)/events/new/page";
import EventDetailPage from "@/app/merchant/(dashboard)/events/[eventId]/page";
import EventDetailClient from "@/components/events/merchant/EventDetailClient";

const owner = { userId: "owner-1", email: "o@example.org", churchId: "church-a", rawRole: "owner", role: "owner", isWgcAdmin: false, permissionsJson: null };

beforeEach(() => {
  session.requireMerchantSession.mockResolvedValue(owner);
  view.resolveViewScope.mockResolvedValue({ effective: { kind: "organization" }, isViewingAsOther: false });
});

const viewingAs = (userId: string) => view.resolveViewScope.mockResolvedValue({ effective: { kind: "user", userId }, isViewingAsOther: true });
const params = <T,>(p: T) => ({ params: Promise.resolve(p), searchParams: Promise.resolve({}) });

const linksTo = (node: unknown, href: string): boolean => {
  if (Array.isArray(node)) return node.some((n) => linksTo(n, href));
  if (!node || typeof node !== "object" || !("props" in node)) return false;
  const props = (node as ReactElement<any>).props as Record<string, unknown>;
  return props.href === href || Object.values(props).some((v) => linksTo(v, href));
};

function find(node: unknown, type: unknown): ReactElement<any> | null {
  if (Array.isArray(node)) return node.map((n) => find(n, type)).find(Boolean) ?? null;
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const el = node as ReactElement<any>;
  if (el.type === type) return el;
  return find(Object.values(el.props as Record<string, unknown>), type);
}
const status = async (permission: "canViewEvents" | "canExportEvents" | "canManageEvents") => {
  const guard = await guardEventsRoute(permission, { read: true });
  return "response" in guard ? guard.response.status : 200;
};
const exportStatus = async () => (await exportGet(new Request("http://x"), params({ eventId: "ev-1" }))).status;
const giftLinksStatus = async () => (await giftLinksGet()).status;
const audienceStatus = async () =>
  (await audiencePost(new Request("http://x", { method: "POST", body: JSON.stringify({ audience: { source: "EVENT" } }) }))).status;
const detail = async () => find(await EventDetailPage(params({ eventId: "ev-1" })), EventDetailClient)!.props;

describe("an owner in their own view", () => {
  it("keeps full access", async () => {
    expect(await exportStatus()).toBe(200);
    expect(await giftLinksStatus()).toBe(200);
    expect(await audienceStatus()).toBe(200);
    await expect(NewEventPage()).resolves.toBeTruthy();
    expect(linksTo(await EventsPage(), "/merchant/events/new")).toBe(true);
    expect(await detail()).toMatchObject({ canManage: true, canManageAttendees: true, canExport: true });
  });
});

describe("viewing as a teammate with no event access", () => {
  beforeEach(() => viewingAs("viewer-2"));
  it("redirects away from the pages", async () => {
    await expect(EventsPage()).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
    await expect(EventDetailPage(params({ eventId: "ev-1" }))).rejects.toThrow("NEXT_REDIRECT /merchant/dashboard");
    await expect(NewEventPage()).rejects.toThrow("NEXT_REDIRECT");
  });
  it("refuses the read APIs", async () => {
    expect(await status("canViewEvents")).toBe(403);
    expect(await exportStatus()).toBe(403);
    expect(await giftLinksStatus()).toBe(403);
    expect(await audienceStatus()).toBe(403);
  });
});

describe("viewing as a fundraiser, who can only view events", () => {
  beforeEach(() => viewingAs("fundraiser-1"));
  it("shows the pages without manage or export controls", async () => {
    expect(linksTo(await EventsPage(), "/merchant/events/new")).toBe(false);
    expect(await detail()).toMatchObject({ canManage: false, canManageAttendees: false, canExport: false });
    await expect(NewEventPage()).rejects.toThrow("NEXT_REDIRECT /merchant/events");
  });
  it("allows reading but not exporting", async () => {
    expect(await status("canViewEvents")).toBe(200);
    expect(await exportStatus()).toBe(403);
    expect(await giftLinksStatus()).toBe(403);
  });
});

describe("writes", () => {
  it("are still judged on the signed-in user", async () => {
    viewingAs("viewer-2");
    expect("auth" in (await guardEventsRoute("canManageEvents"))).toBe(true);
  });
});
