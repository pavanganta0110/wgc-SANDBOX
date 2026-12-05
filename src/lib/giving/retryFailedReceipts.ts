import { prisma } from "@/lib/prisma";
import { sendDonationReceipt } from "@/lib/giving/generateReceipt";
import { LIMIT_REFUSALS, paced } from "@/lib/emailLimits";

const LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_VERSIONS = 4;
const PAGE = 100;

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
export async function retryFailedReceipts(now: Date = new Date(), budgetMs = 270_000, intervalMs?: number): Promise<ReceiptRetrySummary> {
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

    await paced(
      refused,
      deadline,
      async ({ paymentId, churchId }) => {
        tried.add(paymentId);
        summary.checked++;
        try {
          await sendDonationReceipt(paymentId, churchId);
          summary.sent++;
        } catch (err) {
          summary.failed++;
          console.error(`Receipt retry failed for payment ${paymentId}:`, err);
        }
      },
      intervalMs
    );
  }

  return summary;
}
