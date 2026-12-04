import { NextResponse } from "next/server";
import { alertCronMisconfiguration } from "@/lib/cron/alertCronMisconfiguration";
import { withJobRunTracking } from "@/lib/monitoring/jobRunTracking";
import { syncDueRecurringPrices } from "@/lib/giving/merchantPricing";

/**
 * Gives Finix the recurring price of organization rate changes that have now
 * started (see merchantPricing.ts). Moves no money.
 */
export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization");
  if (process.env.NODE_ENV === "production") {
    if (!process.env.CRON_SECRET) {
      console.error("CRON_SECRET is not configured in production");
      alertCronMisconfiguration("apply-merchant-pricing");
      return NextResponse.json({ error: "Configuration Error" }, { status: 500 });
    }
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await withJobRunTracking({ jobName: "apply-merchant-pricing", jobType: "finix" }, async () => {
    const counts = await syncDueRecurringPrices();
    return { processedCount: counts.checked, successCount: counts.applied, failedCount: counts.failed, metadata: counts };
  });

  return NextResponse.json({ success: true, ...result });
}
