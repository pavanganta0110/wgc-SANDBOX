import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { sendWgcEmail } from "@/lib/email";
import { normalizeEmail } from "@/lib/donors/donorContact";
import { isAudience, loadAudience } from "@/lib/announcements/audiences";
import { firstNameOf, fillVars, textToHtml, unsubscribeFooter } from "@/lib/announcements/render";

export const SEND_CHUNK_SIZE = 5;
/** A recipient claimed this long ago and never finished belongs to a send that was cut off. */
const STALE_CLAIM_MS = 15 * 60 * 1000;
export const INTERRUPTED_ERROR = "Sending was interrupted, so this message may or may not have gone out. It was not sent again.";

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || "https://www.wgcpayments.com";

export class AnnouncementError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** A draft test goes only to the admin's own address. Nothing is recorded and no one else is touched. */
export async function sendTestAnnouncement(announcementId: string, toEmail: string, adminName: string | null) {
  const a = await prisma.announcement.findUnique({ where: { id: announcementId } });
  if (!a) throw new AnnouncementError("Announcement not found.", 404);
  const vars = { firstName: firstNameOf(adminName), organizationName: "Your Organization" };
  const subject = `[TEST] ${fillVars(a.subject, vars)}`;
  const result = await sendWgcEmail({
    to: toEmail,
    subject,
    title: fillVars(a.subject, vars),
    badgeText: "WGC Payments",
    bodyHtml: textToHtml(a.bodyText, vars) + unsubscribeFooter(`${appUrl()}/announcements/unsubscribe/test`),
  });
  if (!result.success) throw new AnnouncementError("The test email could not be sent.", 502);
}

/**
 * Starts a send: fixes the recipient list at this moment (so a later change to who is an owner cannot add people
 * mid-send) and moves the announcement from DRAFT to SENDING. Only a draft can be started, so a second click or
 * a second admin cannot start it twice.
 */
export async function startAnnouncement(announcementId: string, adminEmail: string, expectedCount: number) {
  const a = await prisma.announcement.findUnique({ where: { id: announcementId } });
  if (!a) throw new AnnouncementError("Announcement not found.", 404);
  if (!isAudience(a.audience)) throw new AnnouncementError("Choose who this goes to.");
  if (!a.subject.trim() || !a.bodyText.trim()) throw new AnnouncementError("Add a subject and a message first.");

  const people = await loadAudience(a.audience);
  if (people.length === 0) throw new AnnouncementError("No one is in this audience.");
  // The admin confirmed a number on screen; if the audience changed since, they must look again.
  if (people.length !== expectedCount) throw new AnnouncementError(`The audience changed to ${people.length} people since you looked. Review it and send again.`, 409);

  const claim = await prisma.announcement.updateMany({ where: { id: a.id, status: "DRAFT" }, data: { status: "SENDING", sentByEmail: adminEmail } });
  if (claim.count !== 1) throw new AnnouncementError("This announcement was already sent or is being sent.", 409);

  await prisma.announcementRecipient.createMany({
    data: people.map((p) => ({
      announcementId: a.id,
      email: p.email,
      name: p.name,
      organizationId: p.organizationId,
      organizationName: p.organizationName,
      token: randomBytes(16).toString("hex"),
    })),
    skipDuplicates: true,
  });
}

export type ChunkResult = { done: boolean; remaining: number; sent: number; failed: number; skipped: number };

/** Sends the next small batch of a started announcement. Safe to call again and again from the browser. */
export async function sendAnnouncementChunk(announcementId: string): Promise<ChunkResult> {
  const a = await prisma.announcement.findUnique({ where: { id: announcementId } });
  if (!a) throw new AnnouncementError("Announcement not found.", 404);
  if (a.status === "DRAFT") throw new AnnouncementError("This announcement has not been started.", 409);

  // A send cut off mid-way left its recipient claimed. Close it out rather than send again: a missed message is
  // better than the same person getting two.
  await prisma.announcementRecipient.updateMany({
    where: { announcementId: a.id, status: "SENDING", sentAt: { lt: new Date(Date.now() - STALE_CLAIM_MS) } },
    data: { status: "FAILED", error: INTERRUPTED_ERROR, sentAt: null },
  });

  const pending = await prisma.announcementRecipient.findMany({ where: { announcementId: a.id, status: "PENDING" }, take: SEND_CHUNK_SIZE });
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  for (const r of pending) {
    // Claim before sending, so two tabs reading the same pending rows cannot both send to this person.
    const claim = await prisma.announcementRecipient.updateMany({ where: { id: r.id, status: "PENDING" }, data: { status: "SENDING", sentAt: new Date() } });
    if (claim.count === 0) continue;

    const normalized = normalizeEmail(r.email);
    if (!normalized || (await prisma.announcementOptOut.findUnique({ where: { normalizedEmail: normalized }, select: { id: true } }))) {
      await prisma.announcementRecipient.update({ where: { id: r.id }, data: { status: "SKIPPED", error: "Unsubscribed", sentAt: null } });
      skipped++;
      continue;
    }

    const vars = { firstName: firstNameOf(r.name), organizationName: r.organizationName ?? "your organization" };
    const page = `${appUrl()}/announcements/unsubscribe/${r.token}`;
    const result = await sendWgcEmail({
      to: r.email,
      subject: fillVars(a.subject, vars),
      title: fillVars(a.subject, vars),
      badgeText: "WGC Payments",
      bodyHtml: textToHtml(a.bodyText, vars) + unsubscribeFooter(page),
      headers: { "List-Unsubscribe": `<${appUrl()}/api/announcements/unsubscribe/${r.token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    });
    if (result.success) sent++;
    else failed++;
    await prisma.announcementRecipient.update({
      where: { id: r.id },
      data: result.success ? { status: "SENT", sentAt: new Date() } : { status: "FAILED", error: result.error ? String(result.error).slice(0, 300) : "Send failed", sentAt: null },
    });
  }

  const remaining = await prisma.announcementRecipient.count({ where: { announcementId: a.id, status: { in: ["PENDING", "SENDING"] } } });
  const done = remaining === 0;
  if (!done && pending.length === 0) await new Promise((resolve) => setTimeout(resolve, 1_000));
  if (done && a.status !== "SENT") await prisma.announcement.update({ where: { id: a.id }, data: { status: "SENT", sentAt: new Date() } });
  return { done, remaining, sent, failed, skipped };
}

export async function recordAnnouncementOptOut(token: string): Promise<boolean> {
  if (!/^[a-f0-9]{32}$/i.test(token)) return false;
  // The token belongs to either a one-off announcement or a campaign sequence; both end in the same opt-out list.
  const r =
    (await prisma.announcementRecipient.findUnique({ where: { token }, select: { email: true } })) ??
    (await prisma.emailSequenceEnrollment.findUnique({ where: { token }, select: { email: true } }));
  const normalized = normalizeEmail(r?.email);
  if (!normalized) return false;
  await prisma.announcementOptOut.upsert({ where: { normalizedEmail: normalized }, create: { normalizedEmail: normalized }, update: {} });
  return true;
}
