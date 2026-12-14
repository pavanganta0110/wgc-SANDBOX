import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { sendWgcEmail } from "@/lib/email";
import { normalizeEmail } from "@/lib/donors/donorContact";
import { isAudience, loadAudience } from "@/lib/announcements/audiences";
import { firstNameOf, fillVars, textToHtml, unsubscribeFooter } from "@/lib/announcements/render";
import { AnnouncementError } from "@/lib/announcements/send";

export const STOP_RULES = { NONE: "Send every step to everyone", ASK_WGC_ADDED: "Stop for anyone whose organization has added Ask WGC" } as const;
export type StopRule = keyof typeof STOP_RULES;
export const isStopRule = (v: unknown): v is StopRule => typeof v === "string" && Object.hasOwn(STOP_RULES, v);

export const MAX_STEPS = 8;
export const MAX_DELAY_DAYS = 90;
/** A send claimed this long ago and never finished belongs to a run that was cut off. */
const STALE_CLAIM_MS = 15 * 60 * 1000;
const DAY_MS = 86_400_000;
const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || "https://www.wgcpayments.com";

export type StepInput = { delayDays: number; subject: string; bodyText: string };

/** What the admin typed, made safe: whole days within range, trimmed text, at most MAX_STEPS. */
export function cleanSteps(input: unknown): StepInput[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, MAX_STEPS).map((s) => {
    const r = (s ?? {}) as Record<string, unknown>;
    const days = Math.floor(Number(r.delayDays));
    return {
      delayDays: Number.isFinite(days) ? Math.min(Math.max(days, 0), MAX_DELAY_DAYS) : 0,
      subject: typeof r.subject === "string" ? r.subject.trim().slice(0, 150) : "",
      bodyText: typeof r.bodyText === "string" ? r.bodyText.slice(0, 8000) : "",
    };
  });
}

/** True when the organization behind a person has added Ask WGC (paid, in the free days, or cancelled but still running). */
async function hasAddedAsk(organizationId: string | null): Promise<boolean> {
  if (!organizationId) return false;
  const row = await prisma.aiAddonSubscription.findUnique({ where: { organizationId }, select: { status: true, accessEndsAt: true } });
  if (!row) return false;
  if (row.status === "ACTIVE" || row.status === "PAST_DUE") return true;
  return row.status === "CANCELED" && !!row.accessEndsAt && row.accessEndsAt > new Date();
}

/** Sends every step to one address right away, marked [TEST], so the whole series can be read. Records nothing. */
export async function sendTestSequence(sequenceId: string, toEmail: string, adminName: string | null) {
  const steps = await prisma.emailSequenceStep.findMany({ where: { sequenceId }, orderBy: { position: "asc" } });
  if (steps.length === 0) throw new AnnouncementError("Add at least one email first.");
  const vars = { firstName: firstNameOf(adminName), organizationName: "Your Organization" };
  for (const s of steps) {
    const result = await sendWgcEmail({
      to: toEmail,
      subject: `[TEST ${s.position + 1}/${steps.length}, day ${s.delayDays}] ${fillVars(s.subject, vars)}`,
      title: fillVars(s.subject, vars),
      badgeText: "WGC Payments",
      bodyHtml: textToHtml(s.bodyText, vars) + unsubscribeFooter(`${appUrl()}/announcements/unsubscribe/test`),
    });
    if (!result.success) throw new AnnouncementError(`Test email ${s.position + 1} could not be sent.`, 502);
  }
}

/**
 * Starts a draft: fixes who is in it at this moment, moves it to ACTIVE, and enrolls everyone. Only a draft can
 * be started, so a second click or a second admin cannot start it twice.
 */
export async function startSequence(sequenceId: string, expectedCount: number) {
  const seq = await prisma.emailSequence.findUnique({ where: { id: sequenceId }, include: { steps: { orderBy: { position: "asc" } } } });
  if (!seq) throw new AnnouncementError("Campaign not found.", 404);
  if (!isAudience(seq.audience)) throw new AnnouncementError("Choose who this goes to.");
  if (seq.steps.length === 0) throw new AnnouncementError("Add at least one email first.");
  if (seq.steps.some((s) => !s.subject.trim() || !s.bodyText.trim())) throw new AnnouncementError("Every email needs a subject and a message.");

  const people = await loadAudience(seq.audience);
  if (people.length === 0) throw new AnnouncementError("No one is in this audience.");
  if (people.length !== expectedCount) throw new AnnouncementError(`The audience changed to ${people.length} people since you looked. Review it and start again.`, 409);

  const claim = await prisma.emailSequence.updateMany({ where: { id: seq.id, status: "DRAFT" }, data: { status: "ACTIVE", startedAt: new Date() } });
  if (claim.count !== 1) throw new AnnouncementError("This campaign was already started.", 409);
  await prisma.emailSequenceEnrollment.createMany({
    data: people.map((p) => ({
      sequenceId: seq.id,
      email: p.email,
      name: p.name,
      organizationId: p.organizationId,
      organizationName: p.organizationName,
      token: randomBytes(16).toString("hex"),
    })),
    skipDuplicates: true,
  });
}

export type RunResult = { sent: number; failed: number; stopped: number; more: boolean };

/**
 * Sends the steps that are due, at most `limit` emails per call (the daily job and the admin's "send due now" button
 * both call it). For each active person in each active campaign: the next step is the lowest-numbered one with no
 * send recorded; it is due when enrolment + delayDays has passed. A step is claimed by creating its send row, which
 * is unique per person and step, so it can never go out twice, even from two callers at once.
 */
export async function runDueSends(limit = 25, sequenceId?: string): Promise<RunResult> {
  const now = new Date();
  // A run that was cut off left its send claimed. Close it out rather than send again.
  await prisma.emailSequenceSend.updateMany({
    where: { status: "SENDING", createdAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) } },
    data: { status: "FAILED", error: "Sending was interrupted, so this message may or may not have gone out. It was not sent again." },
  });

  const sequences = await prisma.emailSequence.findMany({
    where: { status: "ACTIVE", ...(sequenceId ? { id: sequenceId } : {}) },
    include: { steps: { orderBy: { position: "asc" } } },
  });
  const result: RunResult = { sent: 0, failed: 0, stopped: 0, more: false };

  for (const seq of sequences) {
    const enrollments = await prisma.emailSequenceEnrollment.findMany({ where: { sequenceId: seq.id, status: "ACTIVE" }, include: { sends: { select: { stepId: true } } }, orderBy: { enrolledAt: "asc" }, take: 500 });
    for (const e of enrollments) {
      const done = new Set(e.sends.map((s) => s.stepId));
      const next = seq.steps.find((s) => !done.has(s.id));
      if (!next) {
        await prisma.emailSequenceEnrollment.updateMany({ where: { id: e.id, status: "ACTIVE" }, data: { status: "COMPLETED" } });
        continue;
      }
      if (e.enrolledAt.getTime() + next.delayDays * DAY_MS > now.getTime()) continue;

      if (result.sent + result.failed >= limit) {
        result.more = true;
        return result;
      }

      const normalized = normalizeEmail(e.email);
      const optedOut = normalized ? await prisma.announcementOptOut.findUnique({ where: { normalizedEmail: normalized }, select: { id: true } }) : null;
      if (!normalized || optedOut) {
        await prisma.emailSequenceEnrollment.updateMany({ where: { id: e.id, status: "ACTIVE" }, data: { status: "STOPPED", stopReason: "Unsubscribed" } });
        result.stopped++;
        continue;
      }
      if (seq.stopWhen === "ASK_WGC_ADDED" && (await hasAddedAsk(e.organizationId))) {
        await prisma.emailSequenceEnrollment.updateMany({ where: { id: e.id, status: "ACTIVE" }, data: { status: "STOPPED", stopReason: "Added Ask WGC" } });
        result.stopped++;
        continue;
      }

      // Claim the step. A second caller hits the unique constraint and moves on.
      try {
        await prisma.emailSequenceSend.create({ data: { enrollmentId: e.id, stepId: next.id, status: "SENDING" } });
      } catch {
        continue;
      }
      const vars = { firstName: firstNameOf(e.name), organizationName: e.organizationName ?? "your organization" };
      const page = `${appUrl()}/announcements/unsubscribe/${e.token}`;
      const sent = await sendWgcEmail({
        to: e.email,
        subject: fillVars(next.subject, vars),
        title: fillVars(next.subject, vars),
        badgeText: "WGC Payments",
        bodyHtml: textToHtml(next.bodyText, vars) + unsubscribeFooter(page),
        headers: { "List-Unsubscribe": `<${appUrl()}/api/announcements/unsubscribe/${e.token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      });
      await prisma.emailSequenceSend.update({
        where: { enrollmentId_stepId: { enrollmentId: e.id, stepId: next.id } },
        data: sent.success ? { status: "SENT", sentAt: new Date() } : { status: "FAILED", error: sent.error ? String(sent.error).slice(0, 300) : "Send failed" },
      });
      if (sent.success) result.sent++;
      else result.failed++;
      // That was the last email: they are finished, so the campaign can close without waiting for another run.
      if (done.size + 1 >= seq.steps.length) await prisma.emailSequenceEnrollment.updateMany({ where: { id: e.id, status: "ACTIVE" }, data: { status: "COMPLETED" } });
    }
  }

  // A campaign with nobody left to email is done.
  for (const seq of sequences) {
    const active = await prisma.emailSequenceEnrollment.count({ where: { sequenceId: seq.id, status: "ACTIVE" } });
    if (active === 0) await prisma.emailSequence.updateMany({ where: { id: seq.id, status: "ACTIVE" }, data: { status: "DONE" } });
  }
  return result;
}
