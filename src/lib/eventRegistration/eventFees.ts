import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * An event registration fee: a payment made through an event's own giving link with nothing recorded as a charitable
 * contribution. It is money the organization received, but not a gift, so it stays out of receipts worded as gifts,
 * gift totals and giving statements. An event payment with a contribution (an added donation, or a price above the
 * value of what is received) is still a gift.
 */

async function eventLinkIds(churchIds: string[]): Promise<string[]> {
  const events = await prisma.event.findMany({
    where: { churchId: { in: churchIds }, givingLinkId: { not: null } },
    select: { givingLinkId: true },
  });
  return events.map((e) => e.givingLinkId as string);
}

export type EventFee = { eventName: string; installment: "FULL" | "DEPOSIT" | "BALANCE" };

export async function getEventFee(payment: {
  id: string;
  churchId: string;
  givingLinkId: string | null;
  recordedContributionAmountCents: number | null;
}): Promise<EventFee | null> {
  if (!payment.givingLinkId || payment.recordedContributionAmountCents !== 0) return null;
  const event = await prisma.event.findFirst({
    where: { churchId: payment.churchId, givingLinkId: payment.givingLinkId },
    select: { name: true },
  });
  if (!event) return null;
  const registration = await prisma.eventRegistration.findFirst({
    where: { churchId: payment.churchId, OR: [{ paymentId: payment.id }, { balancePaymentId: payment.id }] },
    select: { balancePaymentId: true, balanceCents: true },
  });
  const installment = registration?.balancePaymentId === payment.id ? "BALANCE" : (registration?.balanceCents ?? 0) > 0 ? "DEPOSIT" : "FULL";
  return { eventName: event.name, installment };
}

/** Transfer ids to leave out of gift totals built from processor transfers. */
export async function loadEventFeeTransferIds(churchId: string): Promise<Set<string>> {
  const links = await eventLinkIds([churchId]);
  if (links.length === 0) return new Set();
  const rows = await prisma.payment.findMany({
    where: { churchId, givingLinkId: { in: links }, recordedContributionAmountCents: 0, finixTransferId: { not: null } },
    select: { finixTransferId: true },
  });
  return new Set(rows.map((r) => r.finixTransferId as string));
}

/** Drops registration fees from a list of processor transfers. */
export async function withoutEventFees<T extends { finixTransferId: string }>(churchId: string, transfers: T[]): Promise<T[]> {
  if (transfers.length === 0) return transfers;
  const fees = await loadEventFeeTransferIds(churchId);
  return fees.size ? transfers.filter((t) => !fees.has(t.finixTransferId)) : transfers;
}

/** The same rule for queries on Payment. Written out so rows with no link or no recorded amount are never dropped. */
export async function notEventFeeWhere(churchIds: string[]): Promise<Prisma.PaymentWhereInput> {
  const links = await eventLinkIds(churchIds);
  if (links.length === 0) return {};
  return {
    AND: [
      {
        OR: [
          { givingLinkId: null },
          { givingLinkId: { notIn: links } },
          { recordedContributionAmountCents: null },
          { recordedContributionAmountCents: { not: 0 } },
        ],
      },
    ],
  };
}

/** The same rule inside raw SQL, where the FinixTransfer row is aliased `t`. */
export function notEventFeeSql(churchId: string): Prisma.Sql {
  return Prisma.sql`and not exists (
    select 1 from "Payment" fp
    join "Event" fe on fe."givingLinkId" = fp."givingLinkId" and fe."churchId" = fp."churchId"
    where fp."churchId" = ${churchId} and fp."finixTransferId" = t."finixTransferId" and fp."recordedContributionAmountCents" = 0
  )`;
}
