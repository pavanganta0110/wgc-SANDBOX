import { prisma } from "@/lib/prisma";
import { computeBenefitValueCents } from "@/lib/eventRegistration/pricing";
import type { Installment } from "@/lib/eventRegistration/deposit";
import { attemptBlocksNewCharge } from "@/lib/payments/transferOutcome";

/**
 * The checks the shared donate route runs when a payment claims to pay for
 * an event registration. Kept here (not inline in the route) so the rules
 * are unit-tested on their own: the registration must belong to this
 * church AND to this event's own dedicated giving link, must still be an
 * unpaid PENDING cart, and the amount being charged must equal the total
 * the server computed when the registration was created — the client's
 * amount is only ever compared, never trusted.
 *
 * With a deposit there are two charges: the deposit while PENDING, then the
 * balance on the CONFIRMED registration. Which one this is is decided here
 * from the stored registration, and only one balance charge may be in flight.
 */

/** How long a claimed balance charge blocks others before its attempt row exists. */
const BALANCE_CLAIM_MS = 2 * 60 * 1000;

export interface EventPaymentContext {
  registrationId: string;
  eventName: string;
  /** Value of what the registrant receives, for the tax-receipt split of THIS charge. */
  benefitValueCents: number;
  installment: Installment;
}

export type EventPaymentGate =
  | { ok: true; ctx: EventPaymentContext }
  | { ok: false; status: number; message: string; retryable: boolean }
  | { ok: false; duplicate: { transferId: string | null; state: string } };

export async function gateEventPayment(params: {
  registrationId: string;
  churchId: string;
  givingLinkId: string;
  clientAttemptId: string;
  isRecurring: boolean;
  donationAmountCents: number;
}): Promise<EventPaymentGate> {
  const { churchId } = params;

  const registration = await prisma.eventRegistration.findFirst({ where: { id: params.registrationId, churchId } });
  const event = registration ? await prisma.event.findFirst({ where: { id: registration.eventId, churchId } }) : null;
  if (!registration || !event || event.givingLinkId !== params.givingLinkId) {
    return { ok: false, status: 404, message: "This registration could not be found. Please refresh and try again.", retryable: false };
  }

  const balanceCents = registration.balanceCents ?? 0;
  const isBalance =
    registration.status === "CONFIRMED" && balanceCents > 0 && Boolean(registration.paymentId) && !registration.balancePaymentId;

  if (!isBalance && (registration.status !== "PENDING" || registration.paymentId)) {
    // A double-click / retried request for the SAME attempt that already
    // went through must read as the original success, not as an
    // "already completed" failure.
    const prior = await prisma.paymentAttempt.findUnique({ where: { clientAttemptId: params.clientAttemptId } });
    if (prior && attemptBlocksNewCharge(prior.status)) {
      return { ok: false, duplicate: { transferId: prior.finixTransferId ?? null, state: prior.status } };
    }
    return { ok: false, status: 409, message: "This registration has already been completed.", retryable: false };
  }

  if (params.isRecurring) {
    return { ok: false, status: 400, message: "Event registrations can't be paid on a recurring schedule.", retryable: false };
  }
  const firstChargeCents = registration.totalCents - balanceCents;
  if (params.donationAmountCents !== (isBalance ? balanceCents : firstChargeCents)) {
    return { ok: false, status: 400, message: "The registration total has changed. Please refresh and try again.", retryable: true };
  }

  if (isBalance) {
    const inProgress = { ok: false as const, status: 409, message: "A payment for this balance is already in progress. Please wait a moment and refresh.", retryable: false };
    const claimedBy = registration.balanceAttemptId;
    if (claimedBy && claimedBy !== params.clientAttemptId) {
      const other = await prisma.paymentAttempt.findUnique({ where: { clientAttemptId: claimedBy } });
      const blocks = other
        ? attemptBlocksNewCharge(other.status)
        : Date.now() - (registration.balanceAttemptAt?.getTime() ?? 0) < BALANCE_CLAIM_MS;
      if (blocks) return inProgress;
    }
    // Compare-and-set: of two simultaneous requests only one gets to charge.
    const claim = await prisma.eventRegistration.updateMany({
      where: { id: registration.id, churchId, balancePaymentId: null, balanceAttemptId: claimedBy, balanceAttemptAt: registration.balanceAttemptAt },
      data: { balanceAttemptId: params.clientAttemptId, balanceAttemptAt: new Date() },
    });
    if (claim.count === 0) return inProgress;
  }

  const [lines, addOns] = await Promise.all([
    prisma.eventRegistrationAddOn.findMany({ where: { registrationId: registration.id, churchId } }),
    prisma.eventAddOn.findMany({ where: { eventId: event.id, churchId } }),
  ]);
  const fmvByAddOn = new Map(addOns.map((a) => [a.id, a.fmvCents]));

  const totalBenefitCents = computeBenefitValueCents({
    event,
    attendeeCount: registration.attendeeCount,
    lines: lines.map((l) => ({ unitPriceCents: l.unitPriceCents, quantity: l.quantity, fmvCents: fmvByAddOn.get(l.addOnId) ?? null })),
  });
  // What the registrant receives is counted against the first charge first, so the
  // two receipts together never report more as a contribution than one would.
  const benefitValueCents =
    balanceCents === 0
      ? totalBenefitCents
      : isBalance
        ? Math.max(0, totalBenefitCents - firstChargeCents)
        : Math.min(totalBenefitCents, firstChargeCents);

  return {
    ok: true,
    ctx: {
      registrationId: registration.id,
      eventName: event.name,
      benefitValueCents,
      installment: balanceCents === 0 ? "FULL" : isBalance ? "BALANCE" : "DEPOSIT",
    },
  };
}
