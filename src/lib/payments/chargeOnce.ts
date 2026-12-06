import { finixClient } from "@/lib/finix/client";

/**
 * For platform charges that always use the same idempotency key for the same bill. If the create call fails, the charge
 * may still exist (lost answer, or this is the retry after one): look it up by the key before calling it a failure.
 */
export async function createTransferOnce(payload: { idempotency_id: string; [key: string]: unknown }) {
  try {
    return await finixClient.createTransfer(payload);
  } catch (err) {
    let earlier: any = null;
    try {
      earlier = await finixClient.findTransferByIdempotencyId(payload.idempotency_id);
    } catch (lookupErr) {
      console.error(`Could not check for an earlier charge with key ${payload.idempotency_id}:`, lookupErr);
    }
    if (earlier && !["FAILED", "CANCELED"].includes(String(earlier.state ?? "").toUpperCase())) return earlier;
    throw err;
  }
}
