"use client";

import { useState } from "react";
import { CheckCircle } from "lucide-react";
import GivingLinkForm from "@/components/giving/GivingLinkForm";
import { formatCents } from "@/lib/format";
import type { PublicEventData } from "@/lib/eventRegistration/loadPublicEvent";

/**
 * Pays what a registration still owes, through the same /api/g/[slug]/donate
 * route as the deposit. The server decides the amount; this only shows it.
 */
export default function BalancePayment({
  event,
  organization,
  checkout,
  light,
  registration,
}: {
  event: PublicEventData["event"];
  organization: PublicEventData["organization"];
  checkout: PublicEventData["checkout"];
  light: PublicEventData["light"];
  registration: {
    id: string;
    state: "DUE" | "PAID" | "UNAVAILABLE";
    confirmationCode: string;
    balanceCents: number;
    depositCents: number;
    dueLabel: string | null;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
  };
}) {
  const [outcome, setOutcome] = useState<null | "paid" | "pending">(registration.state === "PAID" ? "paid" : null);

  return (
    <div className="min-h-screen py-8 px-4" style={{ backgroundColor: light.pageBackground }}>
      <div className="max-w-xl mx-auto rounded-2xl shadow-sm border p-6 sm:p-8" style={{ borderColor: light.borderColor, backgroundColor: light.headerBackground }}>
        <p className="text-sm font-semibold" style={{ color: light.headingColor }}>{organization.name}</p>
        <h1 className="text-xl font-bold mb-1" style={{ color: light.headingColor }}>{event.name}</h1>
        <p className="text-sm mb-4" style={{ color: light.bodyTextColor }}>{event.dateLabel}</p>

        {outcome ? (
          <div role="status" className="text-center py-6">
            <CheckCircle className="w-12 h-12 mx-auto mb-3 text-green-600" aria-hidden="true" />
            <h2 className="text-xl font-bold mb-1" style={{ color: light.headingColor }}>
              {outcome === "pending" ? "Bank payment received, clearing" : "Your balance is paid"}
            </h2>
            <p className="text-sm" style={{ color: light.bodyTextColor }}>
              Code <span className="font-mono">{registration.confirmationCode}</span>
            </p>
          </div>
        ) : registration.state !== "DUE" ? (
          <p role="alert" className="text-sm text-red-600">This registration isn&apos;t open for payment. Please contact {organization.name}.</p>
        ) : checkout && organization.finixMerchantId ? (
          <>
            <div className="rounded-xl border p-4 mb-5 text-sm" style={{ borderColor: light.borderColor, color: light.bodyTextColor }}>
              <p className="font-semibold" style={{ color: light.headingColor }}>{registration.firstName} {registration.lastName}</p>
              <p>Deposit: {formatCents(registration.depositCents)}</p>
              <p className="mt-1 font-bold" style={{ color: light.headingColor }}>
                Balance: {formatCents(registration.balanceCents)}{registration.dueLabel ? `, due ${registration.dueLabel}` : ""}
              </p>
            </div>
            <GivingLinkForm
              slug={checkout.givingLinkSlug}
              finixMerchantId={organization.finixMerchantId}
              churchName={organization.name}
              light={light}
              amountType="VARIABLE"
              fixedAmountCents={null}
              minAmountCents={100}
              maxAmountCents={null}
              suggestedAmountsCents={[]}
              allowCustomAmount
              recurringEnabled={false}
              allowedFrequencies={["MONTHLY"]}
              allowedPaymentMethods={checkout.allowedPaymentMethods}
              feeCoverEnabled={checkout.feeCoverEnabled}
              feeCoverDefaultOn={checkout.feeCoverDefaultOn}
              donorFieldSettings={checkout.donorFieldSettings}
              collectMailingAddress={false}
              pricing={checkout.pricing}
              thankYouMessage=""
              googlePayGatewayMerchantId={checkout.googlePayGatewayMerchantId}
              googlePayMerchantId={checkout.googlePayMerchantId}
              googlePayEnvironment={checkout.googlePayEnvironment}
              serverAvailability={checkout.serverAvailability}
              eventMode={{
                totalCents: registration.balanceCents,
                phoneRequired: false,
                prefill: { firstName: registration.firstName, lastName: registration.lastName, email: registration.email, phone: registration.phone },
                // The registration already exists — charge only what is still owed.
                beforeCharge: async () => ({ registrationId: registration.id }),
              }}
              onResult={(r) => {
                if (r.step === "success" || r.step === "pending") setOutcome(r.step === "pending" ? "pending" : "paid");
              }}
            />
          </>
        ) : (
          <p role="alert" className="text-sm text-red-600">Online payment isn&apos;t available for this event right now.</p>
        )}
      </div>
    </div>
  );
}
