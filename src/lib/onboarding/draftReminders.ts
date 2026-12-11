import { prisma } from "@/lib/prisma";
import { sendWgcEmail } from "@/lib/email";
import { resolvePartnerByOnboardingCode, looksLikeOnboardingCode } from "@/lib/partners/onboardingCode";
import { DRAFT_LINK_DAYS, hashDraftToken, newDraftToken } from "./applicationDrafts";

/** Left alone this long before we assume they are not coming back on their own. */
const IDLE_HOURS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Emails one "finish your application" link per person who started and did not submit.
 * One reminder per email address per 30 days. The email carries no text typed by the
 * visitor, so the form cannot be used to send someone else a message through WGC.
 */
export async function sendDraftReminders(now = new Date()) {
  const since = new Date(now.getTime() - DRAFT_LINK_DAYS * DAY_MS);
  const due = await prisma.onboardingDraft.findMany({
    where: {
      completedAt: null,
      reminderSentAt: null,
      createdAt: { gt: since },
      lastActivityAt: { lt: new Date(now.getTime() - IDLE_HOURS * 60 * 60 * 1000) },
    },
    orderBy: { lastActivityAt: "desc" },
    take: 100,
  });

  const result = { processed: due.length, sent: 0, failed: 0, skipped: 0 };
  const handled = new Set<string>();

  for (const draft of due) {
    if (handled.has(draft.email)) {
      result.skipped++;
      continue;
    }
    handled.add(draft.email);

    const [reminded, applied, account] = await Promise.all([
      prisma.onboardingDraft.findFirst({ where: { email: draft.email, reminderSentAt: { gt: since } }, select: { id: true } }),
      prisma.onboardingApplication.findFirst({ where: { contactEmail: { equals: draft.email, mode: "insensitive" }, submittedAt: { not: null } }, select: { id: true } }),
      prisma.user.findFirst({ where: { email: { equals: draft.email, mode: "insensitive" }, churchId: { not: null } }, select: { id: true } }),
    ]);
    if (reminded || applied || account) {
      result.skipped++;
      continue;
    }

    // A partner may send its own emails, and a passcode partner's form only works inside its screen.
    const partner = looksLikeOnboardingCode(draft.partnerCode) ? await resolvePartnerByOnboardingCode(draft.partnerCode) : null;
    if (partner && (partner.suppressMerchantEmails || partner.embedSignInMode === "PASSCODE")) {
      result.skipped++;
      continue;
    }

    const token = newDraftToken();
    // Claimed before sending, so two overlapping runs never email the same person twice.
    const claim = await prisma.onboardingDraft.updateMany({
      where: { id: draft.id, reminderSentAt: null, completedAt: null },
      data: { reminderSentAt: now, emailTokenHash: hashDraftToken(token) },
    });
    if (claim.count !== 1) {
      result.skipped++;
      continue;
    }

    const query = partner && draft.partnerCode ? `?${new URLSearchParams({ partner: draft.partnerCode, ...(draft.partnerReference ? { ref: draft.partnerReference } : {}) })}` : "";
    // The token goes after "#", which browsers never send to servers or analytics.
    const link = `${process.env.NEXT_PUBLIC_APP_URL || "https://www.wgcpayments.com"}/start${query}#resume=${token}`;

    const sent = await sendWgcEmail({
      to: draft.email,
      subject: "Finish your WGC Payments application",
      title: "Your application is saved",
      previewText: "Pick up where you left off.",
      bodyHtml: `<p>You started an application to accept payments with WGC Payments but didn't finish it. We saved your progress.</p>
        <p style="text-align:center;"><a href="${link}" style="display:inline-block;padding:14px 28px;background-color:#0B1320;color:#FFFFFF;border-radius:8px;text-decoration:none;font-weight:700;">Finish my application</a></p>
        <p>For your security, tax IDs, dates of birth and bank numbers were not saved, so you'll type those again. This link works for 30 days.</p>
        <p>If you didn't start an application, you can ignore this email.</p>`,
    });

    if (sent.success) {
      result.sent++;
    } else {
      result.failed++;
      await prisma.onboardingDraft.update({ where: { id: draft.id }, data: { reminderSentAt: null } });
    }
    await prisma.emailLog.create({
      data: {
        type: "ONBOARDING_DRAFT_REMINDER",
        to: draft.email,
        subject: "Finish your WGC Payments application",
        status: sent.success ? "SENT" : "FAILED",
        sentAt: sent.success ? now : null,
        error: sent.success ? null : String(sent.error?.message ?? sent.error ?? "Send failed").slice(0, 500),
      },
    });
  }

  return result;
}
