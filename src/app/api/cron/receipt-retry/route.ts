import { NextResponse } from "next/server";
import { retryFailedReceipts } from "@/lib/giving/retryFailedReceipts";
import { alertCronMisconfiguration } from "@/lib/cron/alertCronMisconfiguration";
import { withJobRunTracking } from "@/lib/monitoring/jobRunTracking";

/**
 * Daily cron (see vercel.json) — sends again the receipts the email provider
 * refused for being over a limit. Same CRON_SECRET bearer-auth pattern as the
 * other crons.
 */
export const maxDuration = 300;

export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization");
  if (process.env.NODE_ENV === "production") {
    if (!process.env.CRON_SECRET) {
      console.error("CRON_SECRET is not configured in production");
      alertCronMisconfiguration("receipt-retry");
      return NextResponse.json({ error: "Configuration Error" }, { status: 500 });
    }
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await withJobRunTracking({ jobName: "receipt-retry", jobType: "email" }, async () => {
    const r = await retryFailedReceipts();
    return { processedCount: r.checked, successCount: r.sent, failedCount: r.failed };
  });
  return NextResponse.json({ success: true, ...result });
}
