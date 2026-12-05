import { prisma } from "@/lib/prisma";
import { sendDonationReceipt } from "@/lib/giving/generateReceipt";

/** Failures where the email provider refused the send for being over a limit: nothing went out. */
const REFUSED_FOR_LIMIT = /^(rate_limit_exceeded|daily_quota_exceeded|monthly_quota_exceeded)\b/;
const LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_VERSIONS = 4;
const BATCH = 200;
/** Keeps this job under the provider's 10 requests per second, leaving room for live receipts. */
const PAUSE_MS = 250;

export interface ReceiptRetrySummary {
  checked: number;
  sent: number;
  failed: number;
}

/**
 * Sends again the receipts of recent succeeded payments that the email provider
 * refused for being over a limit. A receipt that was sent, or failed for any
 * other reason (bad address, unknown network failure), is left alone.
 */
export async function retryFailedReceipts(now: Date = new Date(), budgetMs = 45_000, pauseMs = PAUSE_MS): Promise<ReceiptRetrySummary> {
  const deadline = Date.now() + budgetMs;
  const summary: ReceiptRetrySummary = { checked: 0, sent: 0, failed: 0 };

  const payments = await prisma.payment.findMany({
    where: { status: "SUCCEEDED", receiptStatus: "FAILED", createdAt: { gte: new Date(now.getTime() - LOOKBACK_MS) } },
    select: { id: true, churchId: true },
    orderBy: { createdAt: "asc" },
    take: BATCH,
  });

  for (const payment of payments) {
    if (Date.now() >= deadline) break;
    const latest = await prisma.donationReceipt.findFirst({
      where: { paymentId: payment.id, churchId: payment.churchId },
      orderBy: { version: "desc" },
      select: { version: true, sentAt: true, failureReason: true },
    });
    if (!latest || latest.sentAt || latest.version >= MAX_VERSIONS || !REFUSED_FOR_LIMIT.test(latest.failureReason ?? "")) continue;

    summary.checked++;
    try {
      await sendDonationReceipt(payment.id, payment.churchId);
      summary.sent++;
    } catch (err) {
      summary.failed++;
      console.error(`Receipt retry failed for payment ${payment.id}:`, err);
    }
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }

  return summary;
}
