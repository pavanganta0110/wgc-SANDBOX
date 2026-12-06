import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { alertCronMisconfiguration } from "@/lib/cron/alertCronMisconfiguration";
import { syncSettlementById, syncSettlements } from "@/lib/finix/sync/syncSettlements";
import { syncFinixDataFromWebhookEvent } from "@/app/api/webhooks/finix/route";
import { recoverStuckAttempts } from "@/lib/payments/recoverAttempts";
import { recoverStuckSetupLinks } from "@/lib/subscriptions/completeSetupLink";
import { recoverStuckInvoiceAttempts } from "@/lib/invoices/invoiceCharge";
import { recoverStuckRefunds } from "@/lib/payments/refunds";
import { withJobRunTracking } from "@/lib/monitoring/jobRunTracking";

/**
 * Periodic reconciliation for two known gaps that webhooks alone can't
 * cover, run on a schedule (see vercel.json) rather than manually patched
 * each time someone notices:
 *
 * 1. Settlements still open (not SETTLED) never get a new webhook just
 *    because another transfer accrued into them — Finix only fires
 *    settlement.* on lifecycle transitions. Re-syncing every open
 *    settlement periodically links any newly-accrued transfers.
 * 2. Webhook syncs that failed all 3 retry attempts (see
 *    src/app/api/webhooks/finix/route.ts) land in FinixRawEventArchive
 *    with processingStatus: FAILED — replay them here instead of leaving
 *    them stuck forever.
 * 3. A settlement WGC has never heard of at all (confirmed against live
 *    data: Finix doesn't fire a settlement.* webhook the moment a batch
 *    opens and starts ACCRUING — only once it reaches AWAITING_APPROVAL
 *    or later). Without this, an accruing settlement is invisible in WGC
 *    until Finix decides to tell us about it. syncSettlements() (list +
 *    upsert, already used by the manual admin "sync everything" button)
 *    run per active merchant here is what actually discovers those.
 */
export const maxDuration = 300;
/** The replay may use this much of the run; the settlement loops stop at STOP_AT_MS. */
const REPLAY_UNTIL_MS = 150_000;
const STOP_AT_MS = 270_000;

export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization");
  if (process.env.NODE_ENV === "production") {
    if (!process.env.CRON_SECRET) {
      console.error("CRON_SECRET is not configured in production");
      alertCronMisconfiguration("reconcile");
      return NextResponse.json({ error: "Configuration Error" }, { status: 500 });
    }
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await withJobRunTracking({ jobName: "reconcile", jobType: "settlement" }, async () => {
    const startedAt = Date.now();
    const stopAt = startedAt + STOP_AT_MS;

    // Stuck PaymentAttempt sweep: a charge Finix accepted but WGC never recorded (lost answer, failed write, crash)
    // is written from its saved snapshot; what cannot be rebuilt is sent to a person. It only reads from Finix.
    const sweep = await recoverStuckAttempts();
    const invoiceSweep = await recoverStuckInvoiceAttempts();
    const refundSweep = await recoverStuckRefunds();
    const setupSweep = await recoverStuckSetupLinks();

    // Replay of failed webhook syncs, oldest first, page by page until none are
    // left or its share of the time is used. Each event is tried once per run.
    let failedEventsFound = 0;
    let eventsRetried = 0;
    let eventsStillFailing = 0;
    const replayDeadline = startedAt + REPLAY_UNTIL_MS;
    const replayed: string[] = [];
    while (Date.now() < replayDeadline) {
      const failedEvents = await prisma.finixRawEventArchive.findMany({
        where: { processingStatus: "FAILED", id: { notIn: replayed } },
        orderBy: { createdAt: "asc" },
        take: 50,
      });
      if (failedEvents.length === 0) break;
      for (const event of failedEvents) {
        if (Date.now() >= replayDeadline) break;
        replayed.push(event.id);
        failedEventsFound++;
        try {
          await syncFinixDataFromWebhookEvent(
            event.entity ?? "",
            event.eventType ?? "",
            event.payloadRedactedJson,
            event.finixEventId ?? event.id,
            event.createdAt
          );
          await prisma.finixRawEventArchive.update({
            where: { id: event.id },
            data: { processingStatus: "COMPLETED", processedAt: new Date(), errorMessage: null },
          });
          eventsRetried++;
        } catch (err: any) {
          console.error(`Reconcile: retry still failing for event ${event.finixEventId}:`, err);
          await prisma.finixRawEventArchive.update({
            where: { id: event.id },
            data: { errorMessage: err?.message ?? String(err) },
          });
          eventsStillFailing++;
        }
      }
    }

    const openSettlements = await prisma.finixSettlement.findMany({
      where: {
        state: { not: "SETTLED" },
        churchId: { not: null },
        finixMerchantId: { not: null },
        updatedAtFinix: { gte: new Date(Date.now() - 48 * 60 * 60 * 1000) },
      },
    });

    let settlementsResynced = 0;
    let settlementErrors = 0;
    for (const settlement of openSettlements) {
      if (Date.now() >= stopAt) break;
      try {
        await syncSettlementById(settlement.finixSettlementId, settlement.finixMerchantId!, settlement.churchId ?? undefined);
        settlementsResynced++;
      } catch (err) {
        console.error(`Reconcile: failed to re-sync settlement ${settlement.finixSettlementId}:`, err);
        settlementErrors++;
      }
    }

    // Discover settlements WGC has no row for yet at all (see point 3 above)
    // — separate from the openSettlements resync loop above, which only
    // re-checks settlements we already know about. Same
    // finixMerchantId-not-null filter as the manual "sync everything"
    // button (src/app/api/admin/finix-sync/all/route.ts), run sequentially
    // to avoid hammering Finix.
    const activeMerchants = await prisma.church.findMany({
      where: { finixMerchantId: { not: null } },
      select: { id: true, finixMerchantId: true },
    });

    let settlementsDiscovered = 0;
    let settlementsUpdated = 0;
    let merchantDiscoveryErrors = 0;
    // Start somewhere different each run, so that if time runs out it is not
    // always the same organizations that are left out.
    const first = Math.floor(Math.random() * activeMerchants.length);
    let merchantsChecked = 0;
    for (const merchant of [...activeMerchants.slice(first), ...activeMerchants.slice(0, first)]) {
      if (Date.now() >= stopAt) break;
      merchantsChecked++;
      if (!merchant.finixMerchantId) continue;
      try {
        const result = await syncSettlements(merchant.finixMerchantId, merchant.id);
        settlementsDiscovered += result.created;
        settlementsUpdated += result.updated;
      } catch (err) {
        console.error(`Reconcile: settlement discovery failed for church ${merchant.id}:`, err);
        merchantDiscoveryErrors++;
      }
    }

    const totalProcessed = settlementsResynced + settlementErrors + merchantsChecked + failedEventsFound + sweep.checked + invoiceSweep.checked + refundSweep.checked + setupSweep.checked;
    const totalFailed = settlementErrors + merchantDiscoveryErrors + eventsStillFailing + sweep.errors + invoiceSweep.errors + refundSweep.errors + setupSweep.errors;
    const totalSucceeded = totalProcessed - totalFailed;

    return {
      processedCount: totalProcessed,
      successCount: totalSucceeded,
      failedCount: totalFailed,
      metadata: {
        settlementsChecked: openSettlements.length,
        settlementsResynced,
        settlementErrors,
        merchantsCheckedForNewSettlements: merchantsChecked,
        merchantsNotReached: activeMerchants.length - merchantsChecked,
        settlementsDiscovered,
        settlementsUpdated,
        merchantDiscoveryErrors,
        failedEventsFound,
        eventsRetried,
        eventsStillFailing,
        stuckAttemptsChecked: sweep.checked,
        stuckAttemptsRecovered: sweep.recovered,
        stuckInvoiceAttempts: invoiceSweep,
        stuckRefunds: refundSweep,
        stuckSetupLinks: setupSweep,
        orphanedChargesFound: sweep.flagged,
        abandonedAttemptsClosed: sweep.closed,
        stuckSweepErrors: sweep.errors,
      },
    };
  });

  return NextResponse.json(result.metadata);
}
