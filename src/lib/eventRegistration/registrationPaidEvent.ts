import { prisma } from "@/lib/prisma";
import { emitEvent } from "@/lib/events/emitEvent";

/**
 * event.registration.paid: tells an integration who paid for which event, and
 * whether it was the deposit, the balance or the whole amount. Call where a
 * Payment first becomes SUCCEEDED; a no-op for any payment no registration
 * points at. Never throws (emitEvent doesn't either).
 */
export async function emitEventRegistrationPaid(churchId: string, paymentId: string): Promise<void> {
  try {
    const registration = await prisma.eventRegistration.findFirst({
      where: { churchId, OR: [{ paymentId }, { balancePaymentId: paymentId }] },
    });
    if (!registration) return;
    const [event, payment] = await Promise.all([
      prisma.event.findFirst({ where: { id: registration.eventId, churchId }, select: { id: true, name: true, slug: true } }),
      prisma.payment.findFirst({ where: { id: paymentId, churchId }, select: { amountCents: true, donationAmountCents: true } }),
    ]);
    if (!event || !payment) return;

    const isBalance = registration.balancePaymentId === paymentId;
    const installment = isBalance ? "BALANCE" : registration.balanceCents > 0 ? "DEPOSIT" : "FULL";
    await emitEvent({
      type: "event.registration.paid",
      churchId,
      data: {
        paymentId,
        installment,
        amountCents: payment.donationAmountCents ?? payment.amountCents,
        chargedCents: payment.amountCents,
        totalCents: registration.totalCents,
        balanceDueCents: installment === "DEPOSIT" && !registration.balancePaymentId ? registration.balanceCents : 0,
        event: { id: event.id, name: event.name, slug: event.slug },
        registration: { id: registration.id, confirmationCode: registration.confirmationCode, attendeeCount: registration.attendeeCount },
        registrant: {
          firstName: registration.registrantFirstName,
          lastName: registration.registrantLastName,
          email: registration.registrantEmail,
        },
      },
    });
  } catch (err) {
    console.error(`Failed to emit event.registration.paid paymentId=${paymentId}:`, err);
  }
}
