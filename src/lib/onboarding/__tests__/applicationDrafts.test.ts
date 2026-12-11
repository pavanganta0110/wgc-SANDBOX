import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  onboardingDraft: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  onboardingApplication: { findFirst: vi.fn() },
  user: { findFirst: vi.fn() },
  emailLog: { create: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/email", () => ({ sendWgcEmail: sendEmail }));
const resolvePartner = vi.hoisted(() => vi.fn());
vi.mock("@/lib/partners/onboardingCode", () => ({
  looksLikeOnboardingCode: (v: unknown) => typeof v === "string",
  resolvePartnerByOnboardingCode: resolvePartner,
}));

import { saveApplicationDraft, hashDraftToken } from "../applicationDrafts";
import { sendDraftReminders } from "../draftReminders";

beforeEach(() => {
  vi.clearAllMocks();
  db.onboardingDraft.findFirst.mockResolvedValue(null);
  db.onboardingDraft.updateMany.mockResolvedValue({ count: 1 });
  db.onboardingApplication.findFirst.mockResolvedValue(null);
  db.user.findFirst.mockResolvedValue(null);
  sendEmail.mockResolvedValue({ success: true });
});

const input = {
  step: 3,
  formData: {
    organizationName: "Grace",
    contactEmail: " Pat@Example.org ",
    businessTaxId: "123456789",
    taxId: "987654321",
    dobYear: "1980",
    routingNumber: "011000015",
    accountNumber: "000111222333",
    framePasscode: "secret-pass",
  },
  associatedOwners: [{ firstName: "Sam", taxId: "555443333", dobYear: "1971" }],
};

describe("saving an unfinished application", () => {
  it("stores the details but never tax IDs, birth dates, bank numbers or passcodes", async () => {
    const token = await saveApplicationDraft(input);
    const data = db.onboardingDraft.create.mock.calls[0][0].data;
    expect(data.email).toBe("pat@example.org");
    expect(data.editTokenHash).toBe(hashDraftToken(token!));
    const stored = JSON.stringify(data);
    for (const secret of ["123456789", "987654321", "1980", "011000015", "000111222333", "secret-pass", "555443333", "1971", token!]) {
      expect(stored).not.toContain(secret);
    }
  });

  it("saves nothing until there is a real email", async () => {
    expect(await saveApplicationDraft({ formData: { contactEmail: "pat@" } })).toBeNull();
    expect(db.onboardingDraft.create).not.toHaveBeenCalled();
  });

  it("updates the same draft when the browser sends its token, keeping the furthest step", async () => {
    db.onboardingDraft.findFirst.mockResolvedValue({ id: "d1", step: 5 });
    expect(await saveApplicationDraft({ ...input, token: "abc" })).toBe("abc");
    expect(db.onboardingDraft.update.mock.calls[0][0]).toMatchObject({ where: { id: "d1" }, data: { step: 5 } });
    expect(db.onboardingDraft.create).not.toHaveBeenCalled();
  });
});

const draft = (over: object = {}) => ({ id: "d1", email: "pat@example.org", organizationName: "<a href=evil>", partnerCode: null, partnerReference: null, ...over });

describe("reminder emails", () => {
  it("emails a link whose token matches what was stored, without any visitor-typed text", async () => {
    db.onboardingDraft.findMany.mockResolvedValue([draft()]);
    expect(await sendDraftReminders()).toMatchObject({ sent: 1, failed: 0 });
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toBe("pat@example.org");
    expect(mail.bodyHtml).not.toContain("evil");
    const token = /#resume=([A-Za-z0-9_-]+)/.exec(mail.bodyHtml)![1];
    expect(db.onboardingDraft.updateMany.mock.calls[0][0].data.emailTokenHash).toBe(hashDraftToken(token));
  });

  it("sends one per person even with several drafts", async () => {
    db.onboardingDraft.findMany.mockResolvedValue([draft(), draft({ id: "d2" })]);
    expect(await sendDraftReminders()).toMatchObject({ sent: 1, skipped: 1 });
  });

  it.each([
    ["was already reminded", () => db.onboardingDraft.findFirst.mockResolvedValue({ id: "x" })],
    ["already applied", () => db.onboardingApplication.findFirst.mockResolvedValue({ id: "x" })],
    ["already has an account", () => db.user.findFirst.mockResolvedValue({ id: "x" })],
  ])("skips someone who %s", async (_label, arrange) => {
    arrange();
    db.onboardingDraft.findMany.mockResolvedValue([draft()]);
    expect(await sendDraftReminders()).toMatchObject({ sent: 0, skipped: 1 });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("stays quiet when the partner sends its own emails", async () => {
    resolvePartner.mockResolvedValue({ id: "p", suppressMerchantEmails: true, embedSignInMode: "CRM_IDENTITY" });
    db.onboardingDraft.findMany.mockResolvedValue([draft({ partnerCode: "ob_x" })]);
    await sendDraftReminders();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("tries again next time if the email fails", async () => {
    sendEmail.mockResolvedValue({ success: false, error: "down" });
    db.onboardingDraft.findMany.mockResolvedValue([draft()]);
    expect(await sendDraftReminders()).toMatchObject({ failed: 1 });
    expect(db.onboardingDraft.update).toHaveBeenCalledWith({ where: { id: "d1" }, data: { reminderSentAt: null } });
  });
});
