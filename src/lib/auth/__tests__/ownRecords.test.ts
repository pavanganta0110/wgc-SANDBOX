/** A fundraiser sees only their own: one donor, events, auctions and students. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    givingLink: { findMany: vi.fn().mockResolvedValue([{ id: "gl1" }]) },
    payment: { findMany: vi.fn().mockResolvedValue([{ donorId: "mine" }]) },
    finixSubscription: { findMany: vi.fn().mockResolvedValue([]) },
    externalDonation: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));
vi.mock("@/lib/auth/viewScope", () => ({ resolveViewScope: vi.fn(async (a: { role: string }) => ({ effective: { kind: a.role === "fundraiser" ? "currentUser" : "organization" } })) }));
vi.mock("@/lib/auth/viewAsAccess", () => ({ resolveViewAsAuth: vi.fn(async (a: unknown) => a) }));

import { auctionVisibilityWhere, canSeeDonor, eventVisibilityWhere, seesWholeOrganization } from "../ownRecords";
import { canPickStudents, canViewStudents } from "@/lib/students/access";

const person = (role: string, permissionsJson: unknown = null) => ({ userId: "u1", churchId: "c1", role, rawRole: role, isWgcAdmin: false, permissionsJson, impersonation: null }) as never;
const fundraiser = person("fundraiser");
const owner = person("owner");

describe("own records", () => {
  it("opens only their own donors", async () => {
    expect(await canSeeDonor(fundraiser, "mine")).toBe(true);
    expect(await canSeeDonor(fundraiser, "someone-elses")).toBe(false);
    expect(await canSeeDonor(owner, "someone-elses")).toBe(true);
    expect(await seesWholeOrganization(fundraiser)).toBe(false);
    expect(await seesWholeOrganization(owner)).toBe(true);
  });

  it("lists only their own events and auctions", async () => {
    expect(await eventVisibilityWhere(fundraiser)).toEqual({ OR: [{ createdByUserId: "u1" }, { givingLinkId: { in: ["gl1"] } }] });
    expect(await auctionVisibilityWhere(fundraiser)).toEqual({ createdByUserId: "u1" });
    expect(await eventVisibilityWhere(owner)).toEqual({});
  });

  it("leaves a fundraiser asked to check guests in able to see the events", async () => {
    expect(await eventVisibilityWhere(person("fundraiser", { canManageEventAttendees: true }))).toEqual({});
  });

  it("keeps the student roster to owners and admins, with names still available for recording a gift", () => {
    expect(canViewStudents(fundraiser)).toBe(false);
    expect(canViewStudents(owner)).toBe(true);
    expect(canViewStudents(person("admin"))).toBe(true);
    expect(canPickStudents(fundraiser)).toBe(true);
  });
});
