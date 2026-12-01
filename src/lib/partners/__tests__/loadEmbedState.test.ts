import { describe, it, expect, vi, beforeEach } from "vitest";

const prismaMock = vi.hoisted(() => ({
  church: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  user: { findMany: vi.fn(), findFirst: vi.fn() },
  onboardingApplication: { findFirst: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { findOrganizationForEmail, loadPartnerEmbedState } from "../loadEmbedState";

const app = (over: Record<string, unknown>) => ({
  status: "SUBMITTED",
  onboardingStatus: null,
  submittedAt: new Date("2026-10-01"),
  organizationName: "Grace",
  legalBusinessName: null,
  updateRequestedItems: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.church.findFirst.mockResolvedValue(null);
  prismaMock.onboardingApplication.findFirst.mockResolvedValue(null);
});

describe("an unlinked location never creates a duplicate organization", () => {
  beforeEach(() => {
    prismaMock.user.findMany.mockResolvedValue([{ churchId: "c_9" }]);
    prismaMock.church.findMany.mockResolvedValue([{ id: "c_9", name: "Building org" }]);
    prismaMock.church.updateMany.mockResolvedValue({ count: 1 });
  });

  it("links the partner's one existing unlinked organization for that person", async () => {
    expect(await loadPartnerEmbedState("p1", "loc_1", "David@X.com")).toEqual({ kind: "ready", churchId: "c_9", organizationName: "Building org" });
    expect(prismaMock.church.findMany.mock.calls[0][0].where).toMatchObject({ partnerId: "p1", partnerReference: null });
    expect(prismaMock.church.updateMany).toHaveBeenCalledWith({ where: { id: "c_9", partnerId: "p1", partnerReference: null }, data: { partnerReference: "loc_1" } });
  });

  it("shows the form when there is no email, no match, or more than one match", async () => {
    expect(await loadPartnerEmbedState("p1", "loc_1")).toEqual({ kind: "form" });
    prismaMock.church.findMany.mockResolvedValue([]);
    expect(await loadPartnerEmbedState("p1", "loc_1", "a@b.com")).toEqual({ kind: "form" });
    prismaMock.church.findMany.mockResolvedValue([{ id: "a", name: "A" }, { id: "b", name: "B" }]);
    expect(await loadPartnerEmbedState("p1", "loc_1", "a@b.com")).toEqual({ kind: "form" });
    expect(prismaMock.church.updateMany).not.toHaveBeenCalled();
  });

  it("shows the form when the reference was claimed in the meantime", async () => {
    prismaMock.church.updateMany.mockResolvedValue({ count: 0 });
    expect(await loadPartnerEmbedState("p1", "loc_1", "a@b.com")).toEqual({ kind: "form" });
  });

  it("does not look for a match once an application exists", async () => {
    prismaMock.onboardingApplication.findFirst.mockResolvedValue(app({}));
    await loadPartnerEmbedState("p1", "loc_1", "a@b.com");
    expect(prismaMock.church.findMany).not.toHaveBeenCalled();
  });
});

describe("what the partner's frame shows", () => {
  it("scopes both lookups by the partner and the reference", async () => {
    await loadPartnerEmbedState("p1", "loc_1");
    expect(prismaMock.church.findFirst.mock.calls[0][0].where).toEqual({ partnerId: "p1", partnerReference: "loc_1" });
    expect(prismaMock.onboardingApplication.findFirst.mock.calls[0][0].where).toEqual({ partnerId: "p1", partnerReference: "loc_1" });
  });

  it("the form when there is no application or it was never submitted", async () => {
    expect(await loadPartnerEmbedState("p1", "r")).toEqual({ kind: "form" });
    prismaMock.onboardingApplication.findFirst.mockResolvedValue(app({ submittedAt: null }));
    expect(await loadPartnerEmbedState("p1", "r")).toEqual({ kind: "form" });
  });

  it("submitted, then under review", async () => {
    prismaMock.onboardingApplication.findFirst.mockResolvedValue(app({}));
    expect(await loadPartnerEmbedState("p1", "r")).toMatchObject({ kind: "pending", stage: "submitted" });
    prismaMock.onboardingApplication.findFirst.mockResolvedValue(app({ onboardingStatus: "UNDER_REVIEW" }));
    expect(await loadPartnerEmbedState("p1", "r")).toMatchObject({ kind: "pending", stage: "under_review" });
  });

  it("information required lists what is missing", async () => {
    prismaMock.onboardingApplication.findFirst.mockResolvedValue(app({ onboardingStatus: "MORE_INFORMATION_REQUIRED", updateRequestedItems: "• Bank letter<br/>• Board list" }));
    expect(await loadPartnerEmbedState("p1", "r")).toMatchObject({ kind: "information_required", organizationName: "Grace", items: ["Bank letter", "Board list"], finixRequests: [] });
  });

  it("approved without an organization yet is setting up, and with one it is ready", async () => {
    prismaMock.onboardingApplication.findFirst.mockResolvedValue(app({ onboardingStatus: "APPROVED" }));
    expect(await loadPartnerEmbedState("p1", "r")).toMatchObject({ kind: "setting_up" });
    prismaMock.church.findFirst.mockResolvedValue({ id: "c1", name: "Grace Community" });
    expect(await loadPartnerEmbedState("p1", "r")).toEqual({ kind: "ready", churchId: "c1", organizationName: "Grace Community" });
  });

  it("rejected", async () => {
    prismaMock.onboardingApplication.findFirst.mockResolvedValue(app({ onboardingStatus: "REJECTED" }));
    expect(await loadPartnerEmbedState("p1", "r")).toMatchObject({ kind: "rejected" });
  });
});

describe("the page follows the person for email-code partners", () => {
  it("returns the person's own organization when it belongs to this partner", async () => {
    prismaMock.user.findFirst.mockResolvedValue({ churchId: "c_grace" });
    prismaMock.church.findFirst.mockResolvedValue({ id: "c_grace", name: "grace church" });
    expect(await findOrganizationForEmail("p1", " Pavan@Lamb.com ")).toEqual({ kind: "ready", churchId: "c_grace", organizationName: "grace church" });
    expect(prismaMock.church.findFirst.mock.calls[0][0].where).toEqual({ id: "c_grace", partnerId: "p1", status: "ACTIVE" });
  });

  it("returns nothing for no email, nobody, or another partner's organization", async () => {
    expect(await findOrganizationForEmail("p1", null)).toBeNull();
    prismaMock.user.findFirst.mockResolvedValue(null);
    expect(await findOrganizationForEmail("p1", "x@y.com")).toBeNull();
    prismaMock.user.findFirst.mockResolvedValue({ churchId: "c_other" });
    prismaMock.church.findFirst.mockResolvedValue(null);
    expect(await findOrganizationForEmail("p1", "x@y.com")).toBeNull();
  });
});
