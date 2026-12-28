/**
 * A bank account typed in by hand (no bank sign-in) comes back from Finix
 * disabled until its owner confirms a $0.01 microdeposit code, and no charge on
 * it can succeed (docs.finix.com, Microdeposit Verification). WGC has no step
 * for that code, so payment routes stop before charging and tell the payer
 * what to do instead.
 */
export const BANK_VERIFICATION_REQUIRED_MESSAGE =
  "This bank account still needs to be verified, so it can't be used yet. You have not been charged. Please connect your bank by signing in to it (instead of typing the account number), or pay by card.";

export function needsBankVerification(instrument: { disabled_code?: string | null } | null | undefined): boolean {
  return instrument?.disabled_code === "MICRODEPOSIT_VERIFICATION_REQUIRED";
}
