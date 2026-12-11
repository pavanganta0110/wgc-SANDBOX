import { NextResponse } from "next/server";
import { sendDraftReminders } from "@/lib/onboarding/draftReminders";
import { alertCronMisconfiguration } from "@/lib/cron/alertCronMisconfiguration";
import { withJobRunTracking } from "@/lib/monitoring/jobRunTracking";

/**
 * Daily cron (see vercel.json) — emails a "finish your application" link to anyone who
 * started the Get Started form and did not submit it. Same CRON_SECRET bearer auth as
 * /api/cron/reconcile.
 */
export const maxDuration = 300;

export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization");
  if (process.env.NODE_ENV === "production") {
    if (!process.env.CRON_SECRET) {
      console.error("CRON_SECRET is not configured in production");
      alertCronMisconfiguration("application-reminders");
      return NextResponse.json({ error: "Configuration Error" }, { status: 500 });
    }
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await withJobRunTracking({ jobName: "application-reminders", jobType: "email" }, async () => {
    const r = await sendDraftReminders();
    return { processedCount: r.processed, successCount: r.sent, failedCount: r.failed, metadata: { skipped: r.skipped } };
  });
  return NextResponse.json({ success: true, ...result });
}
