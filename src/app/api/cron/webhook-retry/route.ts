import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { attemptWebhookDelivery } from "@/lib/webhooks/deliverWebhook";
import { attemptPartnerWebhookDelivery, STALE_PENDING_DELIVERY_SECONDS } from "@/lib/partners/partnerWebhooks";
import { alertCronMisconfiguration } from "@/lib/cron/alertCronMisconfiguration";
import { withJobRunTracking } from "@/lib/monitoring/jobRunTracking";

/**
 * Runs once daily (see vercel.json) — retries any webhook delivery whose
 * nextRetryAt has passed. Daily, not every 15 minutes as originally
 * designed: this project's Vercel plan only allows once-per-day cron
 * schedules (a more frequent expression fails at deploy time), so a
 * failed delivery's automated retry can now be delayed up to ~24h behind
 * its computed backoff time. This does NOT affect the primary delivery
 * path — emitEvent() still attempts every delivery immediately and inline
 * regardless of this cron's cadence; this cron is purely the backstop for
 * deliveries that failed and are waiting on backoff, or for a delivery
 * whose inline attempt never got the chance to run (e.g. the process was
 * recycled). Upgrading the Vercel plan would let this run far more often.
 * Same CRON_SECRET bearer-auth pattern as every other cron in this app.
 */
/**
 * What is due: a failed delivery whose backoff has passed, and a delivery that was queued but never attempted
 * (its request ended first) and has been waiting longer than STALE_PENDING_DELIVERY_SECONDS.
 */
const DUE_WHERE = () => ({
  OR: [
    { status: "FAILED", nextRetryAt: { lte: new Date() } },
    { status: "PENDING", attemptCount: 0, createdAt: { lt: new Date(Date.now() - STALE_PENDING_DELIVERY_SECONDS * 1000) } },
  ],
});

export const maxDuration = 300;

export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization");
  if (process.env.NODE_ENV === "production") {
    if (!process.env.CRON_SECRET) {
      console.error("CRON_SECRET is not configured in production");
      alertCronMisconfiguration("webhook-retry");
      return NextResponse.json({ error: "Configuration Error" }, { status: 500 });
    }
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await withJobRunTracking({ jobName: "webhook-retry", jobType: "webhook" }, async () => {
    const startedAt = Date.now();
    let processed = 0;
    let succeeded = 0;
    let stillFailing = 0;

    /** Pages through what is due until nothing is left or the time is used; each delivery is tried once per run. */
    async function drain(find: (tried: string[]) => Promise<{ id: string }[]>, attempt: (id: string) => Promise<void>, until: number) {
      const tried: string[] = [];
      while (Date.now() < until) {
        const rows = await find(tried);
        if (rows.length === 0) return;
        for (const row of rows) {
          if (Date.now() >= until) return;
          tried.push(row.id);
          processed++;
          await attempt(row.id);
        }
      }
    }

    await drain(
      (tried) => prisma.webhookDelivery.findMany({ where: { ...DUE_WHERE(), id: { notIn: tried } }, select: { id: true }, take: 200 }),
      async (id) => {
        const before = await prisma.webhookDelivery.findUnique({ where: { id }, select: { status: true } });
        await attemptWebhookDelivery(id);
        const after = await prisma.webhookDelivery.findUnique({ where: { id }, select: { status: true } });
        if (before?.status !== "SUCCEEDED" && after?.status === "SUCCEEDED") succeeded++;
        else if (after?.status !== "SUCCEEDED") stillFailing++;
      },
      startedAt + 160_000
    );

    // Partner webhook deliveries wait on the same backoff schedule; they have the rest of the time.
    await drain(
      (tried) => prisma.partnerWebhookDelivery.findMany({ where: { ...DUE_WHERE(), id: { notIn: tried } }, select: { id: true }, take: 200 }),
      async (id) => {
        await attemptPartnerWebhookDelivery(id);
        const after = await prisma.partnerWebhookDelivery.findUnique({ where: { id }, select: { status: true } });
        if (after?.status === "SUCCEEDED") succeeded++;
        else stillFailing++;
      },
      startedAt + 270_000
    );

    return { processedCount: processed, successCount: succeeded, failedCount: stillFailing };
  });

  return NextResponse.json({ success: true, attempted: result.processedCount, succeeded: result.successCount, stillFailing: result.failedCount });
}
