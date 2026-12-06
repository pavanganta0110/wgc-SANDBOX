import type { FinixSubscription } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sendWgcAdminEmail } from "@/lib/email";

/**
 * Tells WGC staff when a recurring charge is not the amount WGC shows for that gift (seen on sandbox: the processor's
 * subscription said $23.00 and charged $24.72). It only reports: it never changes, refunds or cancels anything, and it
 * never fails the webhook that calls it.
 */
export async function alertIfRecurringAmountDiffers(input: {
  churchId: string;
  subscription: Pick<FinixSubscription, "id" | "finixSubscriptionId" | "amountCents">;
  finixTransferId: string;
  chargedCents: number | null | undefined;
  chargedAt: Date;
}): Promise<boolean> {
  const { churchId, subscription, finixTransferId, chargedCents, chargedAt } = input;
  try {
    if (chargedCents == null || subscription.amountCents == null) return false;
    // A change made after this charge does not count: compare with the amount in force when it was made.
    const laterChange = await prisma.subscriptionAction.findFirst({
      where: { churchId, finixSubscriptionId: { in: [subscription.id, subscription.finixSubscriptionId] }, actionType: "UPDATE_AMOUNT", state: "COMPLETED", completedAt: { gt: chargedAt } },
      orderBy: { completedAt: "asc" },
      select: { oldValue: true },
    });
    const before = (laterChange?.oldValue as { amountCents?: unknown } | null | undefined)?.amountCents;
    const expectedCents = typeof before === "number" ? before : subscription.amountCents;
    if (chargedCents === expectedCents) return false;

    const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
    const detail = `Recurring gift ${subscription.finixSubscriptionId} was charged ${dollars(chargedCents)} (transfer ${finixTransferId}, ${chargedAt.toISOString()}) but WGC shows ${dollars(expectedCents)}.`;
    console.error(`Recurring charge amount differs: ${detail}`);
    const church = await prisma.church.findUnique({ where: { id: churchId }, select: { name: true, primaryContactEmail: true, finixMerchantId: true } });
    await sendWgcAdminEmail({
      merchantName: church?.name || churchId,
      contactEmail: church?.primaryContactEmail || "unknown",
      finixMerchantId: church?.finixMerchantId || undefined,
      newStatus: "RECURRING_AMOUNT_MISMATCH",
      whatHappened: detail,
      actionNeeded: "Check the subscription in Finix. If the donor was charged more than the amount they chose, correct the subscription and refund the difference.",
      adminDashboardLink: `${process.env.NEXT_PUBLIC_APP_URL || "https://www.wgcpayments.com"}/admin/merchants`,
      customSubject: `[Action Needed] Recurring charge differs from WGC for ${church?.name || churchId}`,
    });
    return true;
  } catch (err) {
    console.error(`Could not check the amount of recurring charge ${finixTransferId}:`, err);
    return false;
  }
}
