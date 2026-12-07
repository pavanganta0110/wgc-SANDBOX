import { prisma } from "@/lib/prisma";
import { notifyMerchantOfNewDonation } from "@/lib/giving/generateReceipt";
import { paced, retryableFailureWhere } from "@/lib/emailLimits";

const LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 4;
const PAGE = 100;
const SUBJECT_PREFIXES = ["New donation received", "New registration payment"];
const CLAIMED = "Sent again automatically";

export interface NoticeRetrySummary {
  checked: number;
  sent: number;
  failed: number;
}

/**
 * Sends again the organization's "new donation" notices that the email provider
 * refused for being over a limit or answered with its own server error. A notice that has since gone out, or has been
 * tried the maximum number of times, is left alone.
 */
export async function retryFailedDonationNotices(now: Date = new Date(), budgetMs = 60_000, intervalMs?: number): Promise<NoticeRetrySummary> {
  const deadline = Date.now() + budgetMs;
  const summary: NoticeRetrySummary = { checked: 0, sent: 0, failed: 0 };
  const seen = new Set<string>();
  const notice = {
    category: "MERCHANT_NOTIFICATION",
    relatedEntityType: "Payment",
    AND: [{ OR: SUBJECT_PREFIXES.map((prefix) => ({ subject: { startsWith: prefix } })) }],
    createdAt: { gte: new Date(now.getTime() - LOOKBACK_MS) },
  };

  while (Date.now() < deadline) {
    const refused = await prisma.orgEmailLog.findMany({
      where: {
        ...notice,
        status: "FAILED",
        ...retryableFailureWhere(),
        relatedEntityId: { not: null, notIn: [...seen] },
      },
      select: { relatedEntityId: true, churchId: true },
      orderBy: { createdAt: "asc" },
      take: PAGE,
    });
    if (refused.length === 0) break;

    const payments = new Map(refused.map((r) => [r.relatedEntityId as string, r.churchId]));
    const attempts = await prisma.orgEmailLog.findMany({
      where: { ...notice, relatedEntityId: { in: [...payments.keys()] } },
      select: { relatedEntityId: true, status: true },
    });
    for (const id of payments.keys()) seen.add(id);
    const due = [...payments].filter(([id]) => {
      const own = attempts.filter((a) => a.relatedEntityId === id);
      return own.length < MAX_ATTEMPTS && !own.some((a) => a.status === "SENT");
    });

    await paced(
      due,
      deadline,
      async ([paymentId, churchId]) => {
        // Taking the retryable reason off the failed rows is the claim: a second run at the same time finds none left.
        const mine = { ...notice, churchId, relatedEntityId: paymentId, status: "FAILED" };
        const claim = await prisma.orgEmailLog.updateMany({ where: { ...mine, ...retryableFailureWhere() }, data: { failureReason: CLAIMED } });
        if (claim.count === 0) return;
        summary.checked++;
        try {
          await notifyMerchantOfNewDonation(paymentId, churchId);
          const delivered = await prisma.orgEmailLog.findFirst({ where: { ...notice, churchId, relatedEntityId: paymentId, status: "SENT" }, select: { id: true } });
          if (delivered) summary.sent++;
          else summary.failed++;
        } catch (err) {
          summary.failed++;
          console.error(`Donation notice retry failed for payment ${paymentId}:`, err);
          await prisma.orgEmailLog.updateMany({ where: { ...mine, failureReason: CLAIMED }, data: { failureReason: "internal_server_error: the retry did not finish" } });
        }
      },
      intervalMs
    );
  }

  return summary;
}
