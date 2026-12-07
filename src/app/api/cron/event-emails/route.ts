import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { alertCronMisconfiguration } from "@/lib/cron/alertCronMisconfiguration";
import { withJobRunTracking } from "@/lib/monitoring/jobRunTracking";
import { sendDueBalanceReminders } from "@/lib/eventRegistration/eventEmails";
import { BROADCAST_BUDGET_MS, claimAndSendBroadcast, findDueBroadcasts } from "@/lib/eventRegistration/eventBroadcast";

/**
 * Daily cron (see vercel.json) — sends each ACTIVE event's reminder and
 * thank-you email when its merchant-configured day arrives. Sends are
 * claimed in the database before any email goes out, so overlapping runs
 * (or a manual "Send now") never double-email attendees. Same CRON_SECRET
 * bearer-auth pattern as /api/cron/invoice-reminders.
 */
export const maxDuration = 300;

export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization");
  if (process.env.NODE_ENV === "production") {
    if (!process.env.CRON_SECRET) {
      console.error("CRON_SECRET is not configured in production");
      alertCronMisconfiguration("event-emails");
      return NextResponse.json({ error: "Configuration Error" }, { status: 500 });
    }
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await withJobRunTracking({ jobName: "event-emails", jobType: "email" }, async () => {
    const now = new Date();
    const horizon = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000);
    const events = await prisma.event.findMany({
      where: {
        status: "ACTIVE",
        archivedAt: null,
        // Nothing older than the thank-you window can still be due.
        OR: [{ endsAt: { gte: horizon } }, { endsAt: null, startsAt: { gte: horizon } }],
      },
      select: { id: true, churchId: true, startsAt: true, endsAt: true, emailTemplatesJson: true, reminderSentAt: true, thankYouSentAt: true },
      take: 500,
    });

    const balances = await sendDueBalanceReminders(now).catch((err) => {
      console.error("[event-emails] balance reminders failed", err);
      return { sent: 0, failed: 1 };
    });

    const due = findDueBroadcasts(events, now);
    let sent = balances.sent;
    let failed = balances.failed;
    let processed = 0;
    const deadline = Date.now() + BROADCAST_BUDGET_MS;
    for (const d of due) {
      // Left unclaimed for the next run.
      if (Date.now() >= deadline) break;
      try {
        const r = await claimAndSendBroadcast(d.churchId, d.id, d.kind, { deadline });
        if (!r.claimed) continue;
        processed += 1;
        sent += r.sent;
        failed += r.failed;
      } catch (err) {
        failed += 1;
        console.error("[event-emails] broadcast failed", { eventId: d.id, kind: d.kind, err });
      }
    }
    return { processedCount: processed, successCount: sent, failedCount: failed, metadata: { eventsDue: due.length } };
  });
  return NextResponse.json({ success: true, ...result });
}
