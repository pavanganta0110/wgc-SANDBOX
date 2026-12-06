import { prisma } from "@/lib/prisma";
import { getTransferSubscriptionId } from "@/lib/finix/transferSubscriptionId";
import { getFeeRates } from "@/lib/giving/merchantRates";
import { recurringChargePaymentData } from "@/lib/subscriptions/recurringChargePayment";

/**
 * One-time repair: recurring charges that succeeded at Finix but never got a Payment record. Creates only the Payment
 * (and the giving link's totals). It reads the stored transfers; it does not call Finix, send anything, or emit events.
 * Dry run unless `apply` is true.
 *
 * The daily covered-fee job charges the organization from Payment rows, so by default each covered card gift written
 * here is also marked as handled in its table: a backfill moves no money. `allowFeeCollection` leaves them to the job.
 */
export type BackfillRow = {
  finixTransferId: string;
  churchId: string;
  organization: string;
  chargedAt: string;
  amountCents: number;
  action: "create" | "created" | "skipped";
  reason?: string;
  donationAmountCents?: number;
  feeCoveredCents?: number;
  merchantExpectedNetCents?: number;
  donorId?: string | null;
  /** The organization sends gifts to another system on a schedule, which will pick these up. */
  warnings: string[];
};

export async function backfillRecurringPayments(options: { apply?: boolean; churchId?: string; only?: string[]; allowFeeCollection?: boolean } = {}): Promise<BackfillRow[]> {
  if (options.only && options.only.length === 0) throw new Error("The list of chosen transfers is empty.");
  const transfers = await prisma.finixTransfer.findMany({
    where: { type: "DEBIT", state: "SUCCEEDED", churchId: options.churchId ?? { not: null }, OR: [{ subtype: null }, { subtype: { notIn: ["REVERSAL", "RETURN"] } }] },
    orderBy: { createdAtFinix: "asc" },
    select: { finixTransferId: true, finixMerchantId: true, churchId: true, amountCents: true, createdAtFinix: true, createdAt: true, finixPaymentInstrumentId: true, finixBuyerIdentityId: true, finixSubscriptionId: true, rawJsonRedacted: true, tagsJson: true },
  });
  const recurring = transfers
    .map((t) => ({ ...t, subscriptionId: t.finixSubscriptionId ?? getTransferSubscriptionId(t.rawJsonRedacted) ?? getTransferSubscriptionId({ tags: t.tagsJson }) }))
    .filter((t): t is typeof t & { subscriptionId: string } => Boolean(t.subscriptionId));

  const ids = recurring.map((t) => t.finixTransferId);
  const recorded = new Set<string>();
  for (let i = 0; i < ids.length; i += 5000) {
    const slice = ids.slice(i, i + 5000);
    for (const p of await prisma.payment.findMany({ where: { finixTransferId: { in: slice } }, select: { finixTransferId: true } })) recorded.add(p.finixTransferId!);
    for (const p of await prisma.invoicePayment.findMany({ where: { finixTransferId: { in: slice } }, select: { finixTransferId: true } })) recorded.add(p.finixTransferId!);
  }

  const chosen = options.only ? new Set(options.only) : null;
  const unrecorded = recurring.filter((x) => !recorded.has(x.finixTransferId) && (!chosen || chosen.has(x.finixTransferId)));
  const rows: BackfillRow[] = [];
  // A chosen transfer that is not (or no longer) an unrecorded recurring charge is named, not silently dropped.
  const found = new Set(unrecorded.map((x) => x.finixTransferId));
  for (const id of chosen ?? []) {
    if (!found.has(id)) rows.push({ finixTransferId: id, churchId: "", organization: "", chargedAt: "", amountCents: 0, action: "skipped", reason: recorded.has(id) ? "already recorded" : "not an unrecorded recurring charge", warnings: [] });
  }
  for (const t of unrecorded) {
    const churchId = t.churchId!;
    const chargedAt = t.createdAtFinix ?? t.createdAt;
    const church = await prisma.church.findUnique({ where: { id: churchId }, select: { name: true } });
    const row: BackfillRow = { finixTransferId: t.finixTransferId, churchId, organization: church?.name ?? "(missing organization)", chargedAt: chargedAt.toISOString(), amountCents: t.amountCents ?? 0, action: "skipped", warnings: [] };
    rows.push(row);

    const subscription = await prisma.finixSubscription.findUnique({ where: { finixSubscriptionId: t.subscriptionId } });
    if (!church) { row.reason = "the organization no longer exists"; continue; }
    if (!subscription) { row.reason = `subscription ${t.subscriptionId} is not in WGC`; continue; }
    if (subscription.churchId !== churchId) { row.reason = "the subscription belongs to another organization"; continue; }
    if (t.amountCents == null || t.amountCents <= 0) { row.reason = "the stored charge has no amount"; continue; }
    // A payment for the same subscription and amount, within a day, that names no transfer may be this very charge.
    const lookalike = await prisma.payment.findFirst({
      where: { churchId, finixSubscriptionId: subscription.finixSubscriptionId, finixTransferId: null, amountCents: t.amountCents, createdAt: { gte: new Date(chargedAt.getTime() - 864e5), lte: new Date(chargedAt.getTime() + 864e5) } },
      select: { id: true },
    });
    if (lookalike) { row.reason = `payment ${lookalike.id} looks like this charge; check it by hand`; continue; }

    const raw = (t.rawJsonRedacted ?? {}) as { payment_type?: string; card?: { brand?: string } };
    const instrument = t.finixPaymentInstrumentId
      ? await prisma.finixPaymentInstrumentSnapshot.findUnique({ where: { finixPaymentInstrumentId: t.finixPaymentInstrumentId } })
      : null;
    const data = recurringChargePaymentData({
      churchId,
      subscription,
      instrument,
      // The rates in force when the donor was charged, not today's.
      rates: await getFeeRates(churchId, chargedAt),
      charge: { finixTransferId: t.finixTransferId, amountCents: t.amountCents, sourceInstrumentId: t.finixPaymentInstrumentId, buyerIdentityId: t.finixBuyerIdentityId, isBank: raw.payment_type === "bank_account", cardBrand: raw.card?.brand, state: "SUCCEEDED", chargedAt },
    });
    const fees = await prisma.finixFee.findMany({ where: { linkedToId: t.finixTransferId } });
    if (fees.length) data.actualFinixFeesCents = fees.filter((f) => !String(f.feeType || "").toUpperCase().includes("APPLICATION")).reduce((sum, f) => sum + (f.amountCents ?? 0), 0);

    Object.assign(row, { action: "create" as const, donationAmountCents: data.donationAmountCents, feeCoveredCents: data.feeCoveredCents, merchantExpectedNetCents: data.merchantExpectedNetCents, donorId: data.donorId });
    if (!subscription.donorCoversFee && !fees.length) row.warnings.push("expected fee is calculated from the rates in force that day, not read from Finix");
    const feeJobEligible = Boolean(data.donorCoversFee) && data.paymentMethodType === "PAYMENT_CARD" && t.finixMerchantId != null;
    if (feeJobEligible) row.warnings.push(options.allowFeeCollection ? "the daily covered-fee job may collect a fee at Finix for this charge" : "marked so the covered-fee job takes nothing");
    if (await prisma.finixRefundOrReversal.findFirst({ where: { finixOriginalTransferId: t.finixTransferId }, select: { id: true } })) row.warnings.push("this charge has a refund on file");
    if (!options.apply) continue;

    try {
      await prisma.$transaction(async (tx) => {
        await tx.payment.create({ data });
        if (feeJobEligible && !options.allowFeeCollection) {
          await tx.recurringCoveredFee.createMany({
            data: [{ finixTransferId: t.finixTransferId, finixMerchantId: t.finixMerchantId!, churchId, paymentId: data.id!, amountCents: 0, status: "NOT_COLLECTED", error: "Recorded by the backfill; no fee is to be collected for this charge." }],
            skipDuplicates: true,
          });
        }
        if (subscription.givingLinkId) {
          await tx.givingLink.updateMany({ where: { id: subscription.givingLinkId }, data: { successfulDonations: { increment: 1 }, totalCollectedCents: { increment: t.amountCents! } } });
        }
      });
      row.action = "created";
    } catch (err) {
      // The payment's id comes from the transfer, so a charge recorded meanwhile is refused here, totals and all.
      if ((err as { code?: string }).code !== "P2002") throw err;
      Object.assign(row, { action: "skipped" as const, reason: "recorded by someone else meanwhile" });
    }
  }
  return rows;
}
