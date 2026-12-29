import { describe, it, expect, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({ onboardingApplication: { create: vi.fn() }, user: { findUnique: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/finix/client", () => ({ finixClient: {} }));
vi.mock("@/lib/email", () => ({ sendWgcEmail: vi.fn(), sendWgcAdminOnboardingNotification: vi.fn() }));
vi.mock("@/lib/billing/promotionAttribution", () => ({ consumePromotionLeadForSignup: vi.fn() }));
vi.mock("@/lib/partners/onboardingEvents", () => ({ notifyPartnerOfOnboardingStage: vi.fn() }));
vi.mock("@/lib/auth/framePasscode", () => ({ hashFramePasscode: vi.fn(), validateFramePasscode: vi.fn(() => null) }));
vi.mock("@/lib/partners/onboardingCode", () => ({ resolvePartnerByOnboardingCode: vi.fn(async () => null) }));
vi.mock("@/lib/partners/loadEmbedState", () => ({ loadPartnerEmbedState: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => ({ get: vi.fn() })), cookies: vi.fn(async () => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() })) }));

import { POST } from "../route";

const post = (body: Record<string, unknown>) => POST(new Request("https://wgc.test/api/onboarding", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/onboarding max ACH transaction", () => {
  it("refuses more than $10,000 without saving an application", async () => {
    process.env.RECAPTCHA_SECRET_KEY = "";
    const res = await post({ organizationName: "Org", achMaxTransactionAmount: 25000 });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toContain("$10,000");
    expect(prismaMock.onboardingApplication.create).not.toHaveBeenCalled();
  });

  it("lets exactly $10,000 continue", async () => {
    process.env.RECAPTCHA_SECRET_KEY = "";
    await post({ organizationName: "Org", achMaxTransactionAmount: 10000 }).catch(() => undefined);
    expect(prismaMock.onboardingApplication.create).toHaveBeenCalled();
  });
});
