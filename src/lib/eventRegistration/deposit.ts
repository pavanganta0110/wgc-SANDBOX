/**
 * Deposit-then-balance arithmetic for an event registration. Pure (the public
 * form imports it too). The deposit applies to the registration price only;
 * add-ons and any additional gift are paid in full with the deposit.
 */
export function splitDeposit(input: {
  /** Per attendee or per registration, following the event's price mode. Null or 0 = no deposit option. */
  depositCents: number | null | undefined;
  priceMode: string;
  attendeeCount: number;
  registrationAmountCents: number;
  totalCents: number;
}): { dueNowCents: number; balanceCents: number } {
  const units = input.priceMode === "PER_REGISTRATION" ? 1 : input.attendeeCount;
  const deposit = (input.depositCents ?? 0) * units;
  const balanceCents = deposit > 0 ? Math.max(0, input.registrationAmountCents - deposit) : 0;
  return { dueNowCents: input.totalCents - balanceCents, balanceCents };
}

export type Installment = "FULL" | "DEPOSIT" | "BALANCE";
