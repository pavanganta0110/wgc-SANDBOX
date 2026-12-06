import { NextResponse } from "next/server";
import { generateSupportReference, redactSensitiveData, toSafePaymentErrorResponse, type ErrorContext } from "@/lib/utils/errorNormalizer";

/**
 * What an error from a money-moving Finix call (charge, subscription, refund) lets us say.
 *
 * Only a definite refusal means "no money moved". A timeout, a dropped connection, a 5xx or anything we cannot read
 * may come after Finix has already done the work, so it must be reported as unconfirmed and never offer to pay again.
 */
export function isDefinitiveRefusal(err: unknown): boolean {
  const e = err as { status?: unknown; message?: unknown; details?: unknown } | null | undefined;
  const status = typeof e?.status === "number" ? e.status : null;
  if (status === null || status < 400 || status >= 500) return false;
  if (status === 408 || status === 409) return false;
  // "This idempotency id was already used" means an earlier request with the same key did reach Finix.
  let text = String(e?.message ?? "");
  try {
    text += JSON.stringify(e?.details ?? "");
  } catch {
    return false;
  }
  return !/idempot/i.test(text);
}

export const CONFIRMING_PAYMENT_MESSAGE = "We’re confirming your payment. Please do not submit another payment.";

export function confirmingPaymentBody(reference: string = generateSupportReference()) {
  return { success: false as const, code: "PAYMENT_STATUS_UNCERTAIN" as const, message: CONFIRMING_PAYMENT_MESSAGE, reference, retryable: false };
}

export function confirmingPaymentResponse(error?: unknown, context?: ErrorContext) {
  const body = confirmingPaymentBody();
  if (error !== undefined) {
    const redacted = redactSensitiveData(error);
    console.error(
      "[WGC-PAYMENT-UNCONFIRMED]",
      JSON.stringify({
        supportReference: body.reference,
        context: context ? redactSensitiveData(context) : {},
        error: redacted instanceof Error ? { message: redacted.message, stack: redacted.stack } : redacted,
      })
    );
  }
  return NextResponse.json(body, { status: 503 });
}

/** The reply for a failed charge request: "no charge was made" only when Finix definitely refused it. */
export function chargeFailureResponse(error: unknown, noChargeMessage: string, context?: ErrorContext) {
  if (isDefinitiveRefusal(error)) return toSafePaymentErrorResponse(error, "PAYMENT_FAILED", noChargeMessage, true, context);
  return confirmingPaymentResponse(error, context);
}
