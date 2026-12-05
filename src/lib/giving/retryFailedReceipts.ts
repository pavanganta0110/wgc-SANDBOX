import { prisma } from "@/lib/prisma";
import { sendDonationReceipt } from "@/lib/giving/generateReceipt";

/** Failures where the email provider refused the send for being over a limit: nothing went out. */
const LIMIT_REFUSALS = ["rate_limit_exceeded", "daily_quota_exceeded", "monthly_quota_exceeded"];
const LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_VERSIONS = 4;
const PAGE = 100;
/** At most this many sends per interval: under the provider's 10 requests per second, leaving room for live receipts. */
const PER_INTERVAL = 4;
const INTERVAL_MS = 1_000;

export interface ReceiptRetrySummary {
  checked: number;
  sent: number;
  failed: number;
}

/**
 * Sends again the receipts of recent succeeded payments that the email provider
 * refused for being over a limit, oldest first, until none are left or the time
 * budget is used. A receipt that was sent, or failed for any other reason (bad
 * address, unknown network failure), is left alone.
 */
export async function retryFailedReceipts(now: Date = new Date(), budgetMs = 270_000, intervalMs = INTERVAL_MS): Promise<ReceiptRetrySummary> {
  const deadline = Date.now() + budgetMs;
  const summary: ReceiptRetrySummary = { checked: 0, sent: 0, failed: 0 };
  const tried = new Set<string>();

  while (Date.now() < deadline) {
    // The current version of each refused receipt. A retry supersedes it, so a
    // payment drops out once sent, or after its last allowed version.
    const refused = await prisma.donationReceipt.findMany({
      where: {
        sentAt: null,
        supersededAt: null,
        version: { lt: MAX_VERSIONS },
        createdAt: { gte: new Date(now.getTime() - LOOKBACK_MS) },
        OR: LIMIT_REFUSALS.map((name) => ({ failureReason: { startsWith: name } })),
        payment: { status: "SUCCEEDED", receiptStatus: "FAILED" },
        paymentId: { notIn: [...tried] },
      },
      select: { paymentId: true, churchId: true },
      orderBy: { createdAt: "asc" },
      take: PAGE,
    });
    if (refused.length === 0) break;

    for (let i = 0; i < refused.length && Date.now() < deadline; i += PER_INTERVAL) {
      const started = Date.now();
      await Promise.all(
        refused.slice(i, i + PER_INTERVAL).map(async ({ paymentId, churchId }) => {
          tried.add(paymentId);
          summary.checked++;
          try {
            await sendDonationReceipt(paymentId, churchId);
            summary.sent++;
          } catch (err) {
            summary.failed++;
            console.error(`Receipt retry failed for payment ${paymentId}:`, err);
          }
        })
      );
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, intervalMs - (Date.now() - started))));
    }
  }

  return summary;
}
