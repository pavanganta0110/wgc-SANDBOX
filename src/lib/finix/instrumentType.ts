/** Stored instruments carry Finix's type ("BANK_ACCOUNT", "PAYMENT_CARD"); some of WGC's own values say "bank". */
export function isBankInstrumentType(type: string | null | undefined): boolean {
  return /^bank(_account)?$/i.test(type ?? "");
}
