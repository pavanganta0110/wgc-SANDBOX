import { prisma } from "@/lib/prisma";
import { sendDonationReceipt } from "@/lib/giving/generateReceipt";
import { paced, retryableFailureWhere } from "@/lib/emailLimits";

const LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_VERSIONS = 4;
const PAGE = 100;
const STALE_CLAIM_MS = 15 * 60 * 1000;

export interface ReceiptRetrySummary {
  checked: number;
  sent: number;
  failed: number;
}

/**
 * Sends again the receipts of recent succeeded payments that the email provider
 * refused for being over a limit or answered with its own server error, oldest
 * first, until none are left or the time budget is used. A receipt that was sent,
 * or failed for any other reason (bad address, no answer at all), is left alone.
 */
export async function retryFailedReceipts(now: Date = new Date(), budgetMs = 270_000, intervalMs?: number): Promise<ReceiptRetrySummary> {
  const deadline = Date.now() + budgetMs;
  const summary: ReceiptRetrySummary = { checked: 0, sent: 0, failed: 0 };
  const tried = new Set<string>();

  // A run that stopped between taking a receipt and writing the next version leaves none current: give it back.
  await prisma.$executeRaw`
    UPDATE "DonationReceipt" r SET "supersededAt" = NULL
    WHERE r."sentAt" IS NULL AND r."supersededAt" < ${new Date(Date.now() - STALE_CLAIM_MS)}
      AND r."createdAt" >= ${new Date(now.getTime() - LOOKBACK_MS)}
      AND NOT EXISTS (SELECT 1 FROM "DonationReceipt" n WHERE n."paymentId" = r."paymentId" AND n."version" > r."version")`;

  while (Date.now() < deadline) {
    // The current version of each refused receipt. A retry supersedes it, so a
    // payment drops out once sent, or after its last allowed version.
    const refused = await prisma.donationReceipt.findMany({
      where: {
        sentAt: null,
        supersededAt: null,
        version: { lt: MAX_VERSIONS },
        createdAt: { gte: new Date(now.getTime() - LOOKBACK_MS) },
        ...retryableFailureWhere(),
        payment: { status: "SUCCEEDED", receiptStatus: "FAILED" },
        paymentId: { notIn: [...tried] },
      },
      select: { id: true, paymentId: true, churchId: true, version: true },
      orderBy: { createdAt: "asc" },
      take: PAGE,
    });
    if (refused.length === 0) break;

    await paced(
      refused,
      deadline,
      async ({ id, paymentId, churchId, version }) => {
        tried.add(paymentId);
        // Two runs at once see the same list; only the one that takes this version sends the next.
        const claim = await prisma.donationReceipt.updateMany({ where: { id, supersededAt: null, sentAt: null }, data: { supersededAt: new Date() } });
        if (claim.count === 0) return;
        summary.checked++;
        try {
          await sendDonationReceipt(paymentId, churchId);
          summary.sent++;
        } catch (err) {
          summary.failed++;
          console.error(`Receipt retry failed for payment ${paymentId}:`, err);
          // If no new version was written, give this one back so a later run tries again.
          const newer = await prisma.donationReceipt.findFirst({ where: { paymentId, version: { gt: version } }, select: { id: true } });
          if (!newer) await prisma.donationReceipt.updateMany({ where: { id }, data: { supersededAt: null } });
        }
      },
      intervalMs
    );
  }

  return summary;
}
