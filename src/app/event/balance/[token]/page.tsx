import type { Metadata } from "next";
import { notFound } from "next/navigation";
import BalancePayment from "@/components/events/BalancePayment";
import { loadPublicEvent } from "@/lib/eventRegistration/loadPublicEvent";
import { formatEventDate } from "@/lib/eventRegistration/timezone";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pay your balance", robots: { index: false, follow: false } };

/** The registrant's own "pay the rest" page. The unguessable token in the emailed link is the only way in. */
export default async function BalancePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const registration = await prisma.eventRegistration.findUnique({ where: { balanceToken: token } });
  if (!registration || !(registration.balanceCents > 0)) notFound();
  const event = await prisma.event.findFirst({ where: { id: registration.eventId, churchId: registration.churchId } });
  if (!event) notFound();
  // Registration being closed doesn't stop a balance; an unpublished event does (404).
  const data = await loadPublicEvent(event.slug, new Date());
  if (!data.ok) notFound();

  return (
    <BalancePayment
      event={data.event}
      organization={data.organization}
      checkout={data.checkout}
      light={data.light}
      registration={{
        id: registration.id,
        state: registration.balancePaymentId ? "PAID" : registration.status === "CONFIRMED" ? "DUE" : "UNAVAILABLE",
        confirmationCode: registration.confirmationCode,
        balanceCents: registration.balanceCents,
        depositCents: registration.totalCents - registration.balanceCents,
        dueLabel: registration.balanceDueAt ? formatEventDate(registration.balanceDueAt, event.timezone) : null,
        firstName: registration.registrantFirstName,
        lastName: registration.registrantLastName,
        email: registration.registrantEmail,
        phone: registration.registrantPhone ?? "",
      }}
    />
  );
}
