/**
 * The subscription a Finix transfer was charged for, or null for any other transfer.
 *
 * Finix puts it at `tags.subscription_id` on the transfer (confirmed against stored live payloads, which have no
 * top-level `subscription` field). Reading only `subscription` meant no recurring charge ever got a Payment record.
 * The other two spellings are still accepted, matching wgcSubscriptionWebhook.ts.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped Finix payload, matches finix/client.ts convention
export function getTransferSubscriptionId(data: any): string | null {
  const id = data?.tags?.subscription_id || data?.subscription || data?.subscription_id;
  return typeof id === "string" && id ? id : null;
}

/** One webhook-created Payment per recurring charge: the primary key is derived from the transfer id, so the database rejects a second one. */
export function recurringPaymentId(finixTransferId: string): string {
  return `rec_${finixTransferId}`;
}
