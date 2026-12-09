import { describe, it, expect, vi, beforeEach } from "vitest";

const mockPrisma = { user: { findUnique: vi.fn(), findMany: vi.fn() } };
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

const { findUserByEmail } = await import("../findUserByEmail");

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.findUnique.mockResolvedValue(null);
  mockPrisma.user.findMany.mockResolvedValue([]);
});

describe("findUserByEmail", () => {
  it("finds a lower-case account however the address is typed", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ id: "u1", email: "kim@example.org" });
    expect((await findUserByEmail("  Kim@Example.ORG "))?.id).toBe("u1");
    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({ where: { email: "kim@example.org" } });
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
  });

  it("finds an account saved with capitals", async () => {
    mockPrisma.user.findMany.mockResolvedValue([{ id: "u2", email: "Chris@example.org" }]);
    expect((await findUserByEmail("chris@example.org"))?.id).toBe("u2");
  });

  it("does not let a wildcard match somebody else", async () => {
    mockPrisma.user.findMany.mockResolvedValue([{ id: "u3", email: "kim@example.org" }]);
    expect(await findUserByEmail("k_m@example.org")).toBeNull();
    expect(await findUserByEmail("%@example.org")).toBeNull();
  });

  it("refuses to guess between two accounts", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { id: "a", email: "Pat@example.org" },
      { id: "b", email: "PAT@example.org" },
    ]);
    expect(await findUserByEmail("pat@example.org")).toBeNull();
  });

  it("does not query for a blank address", async () => {
    expect(await findUserByEmail("   ")).toBeNull();
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
  });
});
