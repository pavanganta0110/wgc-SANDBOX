import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers({ "x-forwarded-for": "203.0.113.20" })),
}));

const mockPrisma = { user: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() } };
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth/password", () => ({ verifyPassword: vi.fn(async (given: string) => given === "right-password") }));
const mockComplete = vi.fn().mockResolvedValue(undefined);
vi.mock("@/lib/auth/completeMerchantLogin", () => ({ completeMerchantLogin: (...a: unknown[]) => mockComplete(...a) }));
vi.mock("@/lib/sms/authSmsSender", () => ({ sendAuthSms: vi.fn() }));
vi.mock("@/lib/auth/otpSendLimits", () => ({ checkOtpSendLimits: vi.fn(), recordOtpSend: vi.fn(), otpSendLimitMessage: vi.fn() }));
vi.mock("@/lib/auth/otpAuditLog", () => ({ logOtpEvent: vi.fn() }));

const account = { id: "u1", email: "kim@example.org", role: "admin", passwordHash: "hash", disabledAt: null, mfaEnabled: false };

async function login(email: string, password: string) {
  const { POST } = await import("../route");
  return POST(new Request("http://localhost/api/merchant/login", { method: "POST", body: JSON.stringify({ email, password }) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.findUnique.mockImplementation(async ({ where }) => (where.email === account.email ? account : null));
  mockPrisma.user.findMany.mockResolvedValue([]);
});

describe("POST /api/merchant/login", () => {
  it("signs in when the email is typed with capitals or spaces", async () => {
    expect((await login(" Kim@Example.org ", "right-password")).status).toBe(200);
    expect(mockComplete).toHaveBeenCalledTimes(1);
  });

  it("still refuses a wrong password", async () => {
    expect((await login("Kim@Example.org", "nope")).status).toBe(401);
    expect(mockComplete).not.toHaveBeenCalled();
  });
});
