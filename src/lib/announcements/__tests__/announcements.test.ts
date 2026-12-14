import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  church: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  wgcBillingAccount: { findMany: vi.fn() },
  announcement: { findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  announcementRecipient: { createMany: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn(), count: vi.fn(), findUnique: vi.fn() },
  announcementOptOut: { findMany: vi.fn(), findUnique: vi.fn(), upsert: vi.fn() },
}));
const email = vi.hoisted(() => ({ sendWgcEmail: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/email", () => email);

import { loadAudience } from "../audiences";
import { textToHtml, fillVars } from "../render";
import { sendAnnouncementChunk, startAnnouncement, recordAnnouncementOptOut } from "../send";

beforeEach(() => {
  vi.resetAllMocks();
  db.church.findMany.mockResolvedValue([{ id: "c1", name: "Grace" }, { id: "c2", name: "Hope" }, { id: "c3", name: "Joy" }]);
  db.user.findMany.mockResolvedValue([
    { email: "A@x.test", name: "Ann Lee", churchId: "c1" },
    { email: "b@x.test", name: null, churchId: "c2" },
    { email: "a@x.test", name: "Ann Again", churchId: "c3" },
  ]);
  db.wgcBillingAccount.findMany.mockResolvedValue([{ organizationId: "c1" }]);
  db.announcementOptOut.findMany.mockResolvedValue([]);
});

describe("who an announcement goes to", () => {
  it("is each direct organization's owner once, even if one address owns two", async () => {
    const people = await loadAudience("OWNERS_ALL");
    expect(people.map((p) => p.email)).toEqual(["a@x.test", "b@x.test"]);
    // Partner-billed, inactive and disabled are filtered in the query itself.
    expect(db.church.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "ACTIVE", partnerId: null } }));
    expect(db.user.findMany.mock.calls[0][0].where).toMatchObject({ role: "owner", disabledAt: null });
  });
  it("splits by whether the organization has a card", async () => {
    expect((await loadAudience("OWNERS_WITH_CARD")).map((p) => p.organizationName)).toEqual(["Grace"]);
    expect((await loadAudience("OWNERS_NO_CARD")).map((p) => p.organizationName)).toEqual(["Hope", "Joy"]);
  });
  it("leaves out anyone who unsubscribed", async () => {
    db.announcementOptOut.findMany.mockResolvedValue([{ normalizedEmail: "b@x.test" }]);
    expect((await loadAudience("OWNERS_ALL")).map((p) => p.email)).toEqual(["a@x.test"]);
  });
});

describe("the email text", () => {
  it("escapes markup, fills names, and makes lists, paragraphs and links", () => {
    const html = textToHtml("Hi {{firstName}} <script>x</script>\n\n- one\n- two\n\nSee https://wgcpayments.com", { firstName: "Alex", organizationName: "Grace" });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Hi Alex");
    expect(html).toContain("<ul");
    expect(html).toContain('href="https://wgcpayments.com"');
    expect(fillVars("{{organizationName}} {{unknown}}", { firstName: "A", organizationName: "Grace" })).toBe("Grace {{unknown}}");
  });
});

describe("starting a send", () => {
  const draft = { id: "a1", subject: "S", bodyText: "B", audience: "OWNERS_ALL", status: "DRAFT" };
  it("only starts a draft, once, for the audience the admin confirmed", async () => {
    db.announcement.findUnique.mockResolvedValue(draft);
    db.announcement.updateMany.mockResolvedValue({ count: 1 });
    await startAnnouncement("a1", "me@x.test", 2);
    expect(db.announcement.updateMany).toHaveBeenCalledWith({ where: { id: "a1", status: "DRAFT" }, data: { status: "SENDING", sentByEmail: "me@x.test" } });
    expect(db.announcementRecipient.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
  });
  it("refuses when the audience changed since the admin looked, and sends nothing", async () => {
    db.announcement.findUnique.mockResolvedValue(draft);
    await expect(startAnnouncement("a1", "me@x.test", 5)).rejects.toThrow(/changed to 2/);
    expect(db.announcement.updateMany).not.toHaveBeenCalled();
    expect(db.announcementRecipient.createMany).not.toHaveBeenCalled();
  });
  it("refuses a second start", async () => {
    db.announcement.findUnique.mockResolvedValue(draft);
    db.announcement.updateMany.mockResolvedValue({ count: 0 });
    await expect(startAnnouncement("a1", "me@x.test", 2)).rejects.toThrow(/already sent/);
    expect(db.announcementRecipient.createMany).not.toHaveBeenCalled();
  });
});

describe("sending a batch", () => {
  const started = { id: "a1", subject: "Hi {{firstName}}", bodyText: "Body", audience: "OWNERS_ALL", status: "SENDING" };
  const recipient = { id: "r1", email: "a@x.test", name: "Ann Lee", organizationName: "Grace", token: "t".repeat(32) };
  beforeEach(() => {
    db.announcement.findUnique.mockResolvedValue(started);
    db.announcementRecipient.updateMany.mockResolvedValue({ count: 1 });
    db.announcementRecipient.findMany.mockResolvedValue([recipient]);
    db.announcementRecipient.count.mockResolvedValue(0);
    db.announcementOptOut.findUnique.mockResolvedValue(null);
    email.sendWgcEmail.mockResolvedValue({ success: true });
  });
  it("sends with an unsubscribe link and header, then marks the announcement sent", async () => {
    const r = await sendAnnouncementChunk("a1");
    expect(r).toMatchObject({ done: true, sent: 1, failed: 0 });
    const sent = email.sendWgcEmail.mock.calls[0][0];
    expect(sent.subject).toBe("Hi Ann");
    expect(sent.bodyHtml).toContain(`/announcements/unsubscribe/${recipient.token}`);
    expect(sent.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(db.announcement.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "SENT" }) }));
  });
  it("does not send to someone another tab already claimed", async () => {
    db.announcementRecipient.updateMany.mockResolvedValue({ count: 0 });
    await sendAnnouncementChunk("a1");
    expect(email.sendWgcEmail).not.toHaveBeenCalled();
  });
  it("skips an address that unsubscribed after the list was made", async () => {
    db.announcementOptOut.findUnique.mockResolvedValue({ id: "o1" });
    const r = await sendAnnouncementChunk("a1");
    expect(r.skipped).toBe(1);
    expect(email.sendWgcEmail).not.toHaveBeenCalled();
  });
  it("records a failed send and does not retry it on its own", async () => {
    email.sendWgcEmail.mockResolvedValue({ success: false, error: "boom" });
    const r = await sendAnnouncementChunk("a1");
    expect(r.failed).toBe(1);
    expect(db.announcementRecipient.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "FAILED" }) }));
  });
  it("will not send a draft", async () => {
    db.announcement.findUnique.mockResolvedValue({ ...started, status: "DRAFT" });
    await expect(sendAnnouncementChunk("a1")).rejects.toThrow(/not been started/);
  });
});

describe("unsubscribing", () => {
  it("records the address behind a valid token and rejects a made-up one", async () => {
    db.announcementRecipient.findUnique.mockResolvedValue({ email: "A@x.test" });
    expect(await recordAnnouncementOptOut("a".repeat(32))).toBe(true);
    expect(db.announcementOptOut.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { normalizedEmail: "a@x.test" } }));
    expect(await recordAnnouncementOptOut("nope")).toBe(false);
  });
});
