import { describe, it, expect, vi, beforeEach } from "vitest";

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  onboardingApplication: { create: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/finix/client", () => ({ finixClient: {} }));
vi.mock("@/lib/email", () => ({ sendWgcEmail: vi.fn(), sendWgcAdminOnboardingNotification: vi.fn() }));
vi.mock("@/lib/billing/promotionAttribution", () => ({ consumePromotionLeadForSignup: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => ({ get: vi.fn() })), cookies: vi.fn(async () => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() })) }));

import { POST } from "../route";

const post = (body: Record<string, unknown>) => POST(new Request("https://wgc.test/api/onboarding", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.RECAPTCHA_SECRET_KEY = "";
});

describe("POST /api/onboarding contact email", () => {
  it("refuses a contact email that already belongs to another organization's account", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ churchId: "c1" });
    const res = await post({ organizationName: "Second", contactEmail: " owner@example.org " });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("contact_email_in_use");
    expect(prismaMock.user.findUnique).toHaveBeenCalledWith({ where: { email: "owner@example.org" }, select: { churchId: true } });
    expect(prismaMock.onboardingApplication.create).not.toHaveBeenCalled();
  });

  it.each([[null], [{ churchId: null }]])("accepts an email with no organization account (%o)", async (user) => {
    prismaMock.user.findUnique.mockResolvedValue(user);
    prismaMock.onboardingApplication.create.mockRejectedValue(new Error("stop here"));
    const res = await post({ organizationName: "New", contactEmail: "new@example.org" });
    expect(res.status).not.toBe(409);
    expect(prismaMock.onboardingApplication.create).toHaveBeenCalled();
  });

  it("does not reach the account lookup without a valid CAPTCHA", async () => {
    process.env.RECAPTCHA_SECRET_KEY = "test-secret";
    const res = await post({ organizationName: "New", contactEmail: "owner@example.org" });
    expect(res.status).toBe(400);
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
  });
});
