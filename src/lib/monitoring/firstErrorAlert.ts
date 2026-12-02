import { prisma } from "@/lib/prisma";
import { sendWgcEmail } from "@/lib/email";
import { getAlertEmailRecipient } from "./alertRecipients";

/**
 * "First-error" email — the first time a NEW kind of error appears, email us
 * the reason, immediately, even if it is one small error that never crosses an
 * incident threshold. (The incident engine only alerts once failures pile up;
 * the missing-column outage sat unexplained for hours because of that.)
 *
 * "New" = the error group was just created (healthEvents.ts upserts one group
 * per distinct error, so a repeat of the same error only bumps its counter and
 * never reaches here). Same-fingerprint repeats are therefore already grouped:
 * one email per new problem, not one per occurrence.
 *
 * Safety properties, same as alertEngine.ts:
 *  - Never throws, and never calls recordHealthEvent — a failure to send this
 *    email can't feed back into error detection and loop.
 *  - Never emails about Resend itself (that channel is the thing that's broken).
 *  - Storm cap: if many brand-new error kinds appear within the hour, stop
 *    sending these per-error emails (the incident engine covers a real storm),
 *    so a bad deploy can't bury the inbox.
 */

export const FIRST_ERROR_MAX_PER_HOUR = 10;

export interface FirstErrorGroup {
  id: string;
  service: string;
  route?: string | null;
  severity: string;
  message: string;
}

/**
 * Plain-English guess at what is wrong, from the error text. Deliberately a
 * short list of patterns this system has actually hit — a wrong confident
 * guess is worse than none, so anything unrecognised says so.
 */
export function diagnoseLikelyCause(service: string, message: string): string {
  const m = message.toLowerCase();
  if (/p2022|column .* does not exist/.test(m)) {
    return "The code reads a database column that doesn't exist. The database schema is out of sync with the deployed code — check for a recent deploy or preview build that ran a schema change (prisma db push), and whether a column was dropped or never added.";
  }
  if (/p2021|table .* does not exist/.test(m)) {
    return "The code reads a database table that doesn't exist. A table was dropped or never created — check recent deploys and schema changes.";
  }
  if (/timed out fetching a new connection|connection pool/.test(m)) {
    return "The database connection pool is exhausted — too many simultaneous connections, or a slow query holding them. Often follows a traffic spike or a long-running job.";
  }
  if (/can't reach database server|econnrefused|enotfound|server has closed the connection|terminating connection/.test(m)) {
    return "The app can't reach the database. Check Supabase status and whether the project is paused, restarting or over its limits.";
  }
  if (/p2002|unique constraint/.test(m)) {
    return "A duplicate write hit a unique constraint — usually a retry or double-submit. Usually harmless on its own, but check it isn't a payment or webhook being processed twice.";
  }
  if (/p2025|record to (update|delete) not found|no .* found/.test(m)) {
    return "The code tried to update or read a record that isn't there — often a stale link, a deleted record, or a race between two requests.";
  }
  if (service === "Finix" && /401|403|unauthorized|forbidden|credential/.test(m)) {
    return "Finix rejected our credentials or permissions — check the Finix API user/password in the environment and that the key is for the right environment (live vs sandbox).";
  }
  if (service === "Finix" && /timeout|timed out|etimedout|econnreset/.test(m)) {
    return "A call to Finix timed out. Check Finix status; a payment may be in an unknown state — reconciliation will repair it, but check recent payments.";
  }
  if (service === "Webhooks") {
    return "A Finix webhook failed to process. Check that webhook events are retrying and that no payment is stuck pending.";
  }
  if (/fetch failed|network|enotfound|econnreset/.test(m)) {
    return "A network call to an outside service failed. Check whether that service has an outage.";
  }
  return "No known pattern for this error — read the error text below and the System Health error page.";
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fmtCentral(d: Date): string {
  return d.toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZoneName: "short" });
}

export function buildFirstErrorEmail(group: FirstErrorGroup, opts: { wgcReference?: string; release?: string | null; now?: Date } = {}): { subject: string; lines: string[] } {
  const now = opts.now ?? new Date();
  const shortMsg = group.message.replace(/\s+/g, " ").trim();
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "https://www.wgcpayments.com";
  const subject = `New error — ${group.service}: ${shortMsg.slice(0, 80)}`;
  const lines = [
    `A new kind of error just appeared (${group.severity}).`,
    "",
    `Service: ${group.service}`,
    ...(group.route ? [`Where: ${group.route}`] : []),
    `First seen: ${fmtCentral(now)}`,
    ...(opts.release ? [`Deploy: ${opts.release.slice(0, 7)}`] : []),
    ...(opts.wgcReference ? [`Reference: ${opts.wgcReference}`] : []),
    "",
    `Error: ${shortMsg.slice(0, 400)}`,
    "",
    `Likely cause: ${diagnoseLikelyCause(group.service, shortMsg)}`,
    "",
    `Details: ${baseUrl}/admin/system-health/errors/${group.id}`,
    "",
    "You get this once per new kind of error. If it keeps happening, an incident alert follows.",
  ];
  return { subject, lines };
}

/** Called from healthEvents.ts the moment an error group is first created. Never throws. */
export async function notifyFirstError(group: FirstErrorGroup, opts: { wgcReference?: string; release?: string | null } = {}): Promise<void> {
  try {
    // Never email about Resend by email — see module comment.
    if (group.service === "Resend") return;

    const recipient = getAlertEmailRecipient();
    if (!recipient) return;

    const recentNew = await prisma.systemErrorGroup.count({ where: { firstSeenAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } } });
    if (recentNew > FIRST_ERROR_MAX_PER_HOUR) return;

    const { subject, lines } = buildFirstErrorEmail(group, opts);
    await sendWgcEmail({
      to: recipient,
      subject,
      title: subject,
      badgeText: "New error",
      bodyHtml: lines.map((l) => (l ? `<p>${escapeHtml(l)}</p>` : "")).join(""),
    });
  } catch (err) {
    console.error("[notifyFirstError] failed:", err);
  }
}
