import { NextResponse } from "next/server";
import { alertCronMisconfiguration } from "@/lib/cron/alertCronMisconfiguration";
import { withJobRunTracking } from "@/lib/monitoring/jobRunTracking";
import { runDueSends } from "@/lib/announcements/sequences";

/**
 * Daily cron (see vercel.json): sends the campaign emails that have come due. Same CRON_SECRET bearer auth as the
 * other cron routes. Stops at about four minutes and carries on the next day, never twice (see runDueSends).
 */
export const maxDuration = 300;

export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization");
  if (process.env.NODE_ENV === "production") {
    if (!process.env.CRON_SECRET) {
      console.error("CRON_SECRET is not configured in production");
      alertCronMisconfiguration("email-sequences");
      return NextResponse.json({ error: "Configuration Error" }, { status: 500 });
    }
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  } else if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await withJobRunTracking({ jobName: "email-sequences", jobType: "email" }, async () => {
    const started = Date.now();
    const total = { sent: 0, failed: 0, stopped: 0 };
    for (let i = 0; i < 500 && Date.now() - started < 240_000; i++) {
      const r = await runDueSends(25);
      total.sent += r.sent;
      total.failed += r.failed;
      total.stopped += r.stopped;
      if (!r.more) break;
    }
    return { processedCount: total.sent + total.failed, successCount: total.sent, failedCount: total.failed, metadata: { stopped: total.stopped } };
  });
  return NextResponse.json({ success: true, ...result });
}
