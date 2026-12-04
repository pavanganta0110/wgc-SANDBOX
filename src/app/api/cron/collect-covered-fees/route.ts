import { NextResponse } from "next/server";
import { alertCronMisconfiguration } from "@/lib/cron/alertCronMisconfiguration";
import { withJobRunTracking } from "@/lib/monitoring/jobRunTracking";
import { collectDueRecurringCoveredFees } from "@/lib/subscriptions/recurringCoveredFee";

/**
 * Collects the donor-covered difference on monthly card gifts, once Finix has
 * posted its own fee (see recurringCoveredFee.ts). This debits merchants; it
 * is not a reconciliation job.
 */
export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization");
  if (process.env.NODE_ENV === "production") {
    if (!process.env.CRON_SECRET) {
      console.error("CRON_SECRET is not configured in production");
      alertCronMisconfiguration("collect-covered-fees");
      return NextResponse.json({ error: "Configuration Error" }, { status: 500 });
    }
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await withJobRunTracking({ jobName: "collect-covered-fees", jobType: "finix" }, async () => {
    const counts = await collectDueRecurringCoveredFees();
    return { processedCount: counts.checked, successCount: counts.collected, failedCount: counts.failed + counts.needs_review, metadata: counts };
  });

  return NextResponse.json({ success: true, ...result });
}
