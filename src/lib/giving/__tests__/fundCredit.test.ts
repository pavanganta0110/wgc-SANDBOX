import { describe, it, expect, vi, beforeEach } from "vitest";

const mockPrisma = vi.hoisted(() => ({ fund: { findFirst: vi.fn() }, user: { findFirst: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

import { resolveFundCreditedUserId } from "@/lib/giving/fundCredit";

beforeEach(() => vi.clearAllMocks());

describe("resolveFundCreditedUserId", () => {
  it("credits the chosen fund's fundraiser over the link owner", async () => {
    mockPrisma.fund.findFirst.mockResolvedValue({ creditedUserId: "staff-b" });
    mockPrisma.user.findFirst.mockResolvedValue({ id: "staff-b" });
    expect(await resolveFundCreditedUserId("church-a", "fund-b", "director")).toBe("staff-b");
    expect(mockPrisma.fund.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "fund-b", churchId: "church-a" } }));
    expect(mockPrisma.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "staff-b", churchId: "church-a", disabledAt: null } }));
  });

  it("keeps the link owner when the fund has no fundraiser", async () => {
    mockPrisma.fund.findFirst.mockResolvedValue({ creditedUserId: null });
    expect(await resolveFundCreditedUserId("church-a", "fund-general", "director")).toBe("director");
    expect(mockPrisma.user.findFirst).not.toHaveBeenCalled();
  });

  it("keeps the link owner when the gift has no fund, without any lookup", async () => {
    expect(await resolveFundCreditedUserId("church-a", null, "director")).toBe("director");
    expect(mockPrisma.fund.findFirst).not.toHaveBeenCalled();
  });

  it("falls back to the link owner when the fundraiser is disabled or from another organization", async () => {
    mockPrisma.fund.findFirst.mockResolvedValue({ creditedUserId: "gone" });
    mockPrisma.user.findFirst.mockResolvedValue(null);
    expect(await resolveFundCreditedUserId("church-a", "fund-b", "director")).toBe("director");
  });

  it("credits the fund's fundraiser on a link with no owner", async () => {
    mockPrisma.fund.findFirst.mockResolvedValue({ creditedUserId: "staff-b" });
    mockPrisma.user.findFirst.mockResolvedValue({ id: "staff-b" });
    expect(await resolveFundCreditedUserId("church-a", "fund-b", null)).toBe("staff-b");
  });
});
