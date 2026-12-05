import { NextResponse } from "next/server";
import { retryFailedReceipts } from "@/lib/giving/retryFailedReceipts";
import { retryFailedDonationNotices } from "@/lib/giving/retryFailedNotices";
import { retryRefusedCampaignEmails } from "@/lib/giving/campaignSender";
import { alertCronMisconfiguration } from "@/lib/cron/alertCronMisconfiguration";
import { withJobRunTracking } from "@/lib/monitoring/jobRunTracking";

/**
 * Daily cron (see vercel.json) — sends again the receipts, "new donation" notices
 * and campaign emails the email provider refused for being over a limit. Same CRON_SECRET bearer-auth pattern as the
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
    // Receipts first; each later step gets what is left of the function's time.
    const deadline = Date.now() + 270_000;
    const receipts = await retryFailedReceipts(new Date(), 180_000);
    const notices = await retryFailedDonationNotices(new Date(), Math.max(0, Math.min(45_000, deadline - Date.now())));
    const campaigns = await retryRefusedCampaignEmails(new Date(), Math.max(0, deadline - Date.now()));
    const all = [receipts, notices, campaigns];
    return {
      processedCount: all.reduce((n, r) => n + r.checked, 0),
      successCount: all.reduce((n, r) => n + r.sent, 0),
      failedCount: all.reduce((n, r) => n + r.failed, 0),
      metadata: { receipts, notices, campaigns },
    };
  });
  return NextResponse.json({ success: true, ...result });
}
