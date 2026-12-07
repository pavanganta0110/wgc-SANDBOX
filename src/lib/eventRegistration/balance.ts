import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { appOrigin } from "@/lib/eventRegistration/eventConfig";

/** The unguessable secret in a registrant's "pay the rest" link. */
export const generateBalanceToken = () => randomBytes(24).toString("base64url");

export const balancePageUrl = (token: string) => `${appOrigin()}/event/balance/${token}`;

/** Links the balance charge to its registration. Idempotent: only the first charge is recorded. */
export async function recordBalancePayment(registrationId: string, opts: { paymentId: string; paidAt: Date | null }): Promise<void> {
  await prisma.eventRegistration.updateMany({
    where: { id: registrationId, balancePaymentId: null },
    data: { balancePaymentId: opts.paymentId, balancePaidAt: opts.paidAt, balanceFailedPaymentId: null },
  });
}
