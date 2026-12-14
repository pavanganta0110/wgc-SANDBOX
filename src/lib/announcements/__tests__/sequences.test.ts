import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  church: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  wgcBillingAccount: { findMany: vi.fn() },
  announcementOptOut: { findMany: vi.fn(), findUnique: vi.fn() },
  aiAddonSubscription: { findUnique: vi.fn() },
  emailSequence: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  emailSequenceStep: { findMany: vi.fn() },
  emailSequenceEnrollment: { findMany: vi.fn(), updateMany: vi.fn(), createMany: vi.fn(), count: vi.fn() },
  emailSequenceSend: { create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
}));
const email = vi.hoisted(() => ({ sendWgcEmail: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/email", () => email);

import { cleanSteps, runDueSends, startSequence } from "../sequences";

const DAY = 86_400_000;
const steps = [
  { id: "s0", position: 0, delayDays: 0, subject: "Hi {{firstName}}", bodyText: "one" },
  { id: "s1", position: 1, delayDays: 3, subject: "Reminder", bodyText: "two" },
];
const enrollment = (over = {}) => ({ id: "e1", email: "a@x.test", name: "Ann Lee", organizationId: "c1", organizationName: "Grace", token: "t".repeat(32), enrolledAt: new Date(Date.now() - 1000), sends: [], ...over });

beforeEach(() => {
  vi.resetAllMocks();
  db.emailSequence.findMany.mockResolvedValue([{ id: "q1", stopWhen: "NONE", status: "ACTIVE", steps }]);
  db.emailSequenceEnrollment.findMany.mockResolvedValue([enrollment()]);
  db.emailSequenceEnrollment.count.mockResolvedValue(1);
  db.announcementOptOut.findUnique.mockResolvedValue(null);
  db.emailSequenceSend.create.mockResolvedValue({});
  email.sendWgcEmail.mockResolvedValue({ success: true });
});

describe("campaign steps from the admin", () => {
  it("keeps whole days in range, trims, and caps the count", () => {
    const out = cleanSteps([{ delayDays: -4, subject: "  S  ", bodyText: "B" }, { delayDays: 999, subject: "x", bodyText: "y" }, { delayDays: "2.9", subject: "x", bodyText: "y" }, ...Array(20).fill({})]);
    expect(out).toHaveLength(8);
    expect(out.map((s) => s.delayDays).slice(0, 3)).toEqual([0, 90, 2]);
    expect(out[0].subject).toBe("S");
    expect(cleanSteps("nope")).toEqual([]);
  });
});

describe("starting a campaign", () => {
  const seq = { id: "q1", audience: "OWNERS_ALL", steps };
  beforeEach(() => {
    db.church.findMany.mockResolvedValue([{ id: "c1", name: "Grace" }]);
    db.user.findMany.mockResolvedValue([{ email: "a@x.test", name: "Ann", churchId: "c1" }]);
    db.wgcBillingAccount.findMany.mockResolvedValue([]);
    db.announcementOptOut.findMany.mockResolvedValue([]);
  });
  it("enrolls the confirmed people, once", async () => {
    db.emailSequence.findUnique.mockResolvedValue(seq);
    db.emailSequence.updateMany.mockResolvedValue({ count: 1 });
    await startSequence("q1", 1);
    expect(db.emailSequence.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "q1", status: "DRAFT" } }));
    expect(db.emailSequenceEnrollment.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
  });
  it("refuses when the audience changed, an email is empty, or it was already started", async () => {
    db.emailSequence.findUnique.mockResolvedValue(seq);
    await expect(startSequence("q1", 9)).rejects.toThrow(/changed to 1/);
    db.emailSequence.findUnique.mockResolvedValue({ ...seq, steps: [{ ...steps[0], subject: "" }] });
    await expect(startSequence("q1", 1)).rejects.toThrow(/subject and a message/);
    db.emailSequence.findUnique.mockResolvedValue(seq);
    db.emailSequence.updateMany.mockResolvedValue({ count: 0 });
    await expect(startSequence("q1", 1)).rejects.toThrow(/already started/);
    expect(db.emailSequenceEnrollment.createMany).not.toHaveBeenCalled();
  });
});

describe("sending what is due", () => {
  it("sends the first email right away, with an unsubscribe link and header", async () => {
    const r = await runDueSends();
    expect(r.sent).toBe(1);
    expect(db.emailSequenceSend.create).toHaveBeenCalledWith({ data: { enrollmentId: "e1", stepId: "s0", status: "SENDING" } });
    const sent = email.sendWgcEmail.mock.calls[0][0];
    expect(sent.subject).toBe("Hi Ann");
    expect(sent.bodyHtml).toContain("/announcements/unsubscribe/");
    expect(sent.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });
  it("does not send the next email before its day", async () => {
    db.emailSequenceEnrollment.findMany.mockResolvedValue([enrollment({ sends: [{ stepId: "s0" }], enrolledAt: new Date(Date.now() - 2 * DAY) })]);
    expect((await runDueSends()).sent).toBe(0);
    expect(email.sendWgcEmail).not.toHaveBeenCalled();
  });
  it("sends the next email once its day has come, and finishes the person after the last one", async () => {
    db.emailSequenceEnrollment.findMany.mockResolvedValue([enrollment({ sends: [{ stepId: "s0" }], enrolledAt: new Date(Date.now() - 4 * DAY) })]);
    expect((await runDueSends()).sent).toBe(1);
    expect(db.emailSequenceSend.create).toHaveBeenCalledWith({ data: { enrollmentId: "e1", stepId: "s1", status: "SENDING" } });
    expect(db.emailSequenceEnrollment.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: "COMPLETED" } }));
  });
  it("never sends a step another run already claimed", async () => {
    db.emailSequenceSend.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    expect((await runDueSends()).sent).toBe(0);
    expect(email.sendWgcEmail).not.toHaveBeenCalled();
  });
  it("stops a person who unsubscribed", async () => {
    db.announcementOptOut.findUnique.mockResolvedValue({ id: "o1" });
    const r = await runDueSends();
    expect(r.stopped).toBe(1);
    expect(email.sendWgcEmail).not.toHaveBeenCalled();
    expect(db.emailSequenceEnrollment.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: "STOPPED", stopReason: "Unsubscribed" } }));
  });
  it("stops a person whose organization added Ask WGC, only when the campaign says so", async () => {
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "ACTIVE", accessEndsAt: null });
    expect((await runDueSends()).sent).toBe(1); // stopWhen NONE: still sent
    vi.clearAllMocks();
    db.emailSequence.findMany.mockResolvedValue([{ id: "q1", stopWhen: "ASK_WGC_ADDED", status: "ACTIVE", steps }]);
    db.emailSequenceEnrollment.findMany.mockResolvedValue([enrollment()]);
    db.emailSequenceEnrollment.count.mockResolvedValue(1);
    db.announcementOptOut.findUnique.mockResolvedValue(null);
    db.aiAddonSubscription.findUnique.mockResolvedValue({ status: "ACTIVE", accessEndsAt: null });
    const r = await runDueSends();
    expect(r.stopped).toBe(1);
    expect(email.sendWgcEmail).not.toHaveBeenCalled();
  });
  it("records a failed send and does not try that email again", async () => {
    email.sendWgcEmail.mockResolvedValue({ success: false, error: "boom" });
    const r = await runDueSends();
    expect(r.failed).toBe(1);
    expect(db.emailSequenceSend.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "FAILED" }) }));
  });
  it("sends no more than the limit in one run and says there is more", async () => {
    db.emailSequenceEnrollment.findMany.mockResolvedValue([enrollment({ id: "e1", email: "a@x.test" }), enrollment({ id: "e2", email: "b@x.test" })]);
    const r = await runDueSends(1);
    expect(r).toMatchObject({ sent: 1, more: true });
  });
  it("closes a campaign with nobody left", async () => {
    db.emailSequenceEnrollment.count.mockResolvedValue(0);
    await runDueSends();
    expect(db.emailSequence.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: "DONE" } }));
  });
});
