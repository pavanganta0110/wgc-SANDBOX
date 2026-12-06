import { prisma } from "@/lib/prisma";

/** Tag put on every charge and subscription so it can be matched back to the attempt that asked for it. */
export const ATTEMPT_KEY_TAG = "wgc_attempt_key";

export type ChargeSnapshotKind = "GIFT" | "SUBSCRIPTION" | "INVOICE" | "SETUP_LINK";

/** The charge was not requested because its details could not be written down first. No money has moved. */
export class ChargeNotSavedError extends Error {
  constructor(cause: unknown) {
    super("The payment could not be started. No charge was made. Please try again.", { cause });
    this.name = "ChargeNotSavedError";
  }
}

const RETRY_AFTER_MS = [200, 600];

/**
 * What WGC meant to record for a charge, saved before the charge is requested. If the answer is lost, the database
 * write fails or the server dies, recovery writes exactly this, without recalculating fees, funds or attribution.
 *
 * Required: if it cannot be saved, this throws and the charge must not be requested. A database that cannot take this
 * row could not record the payment either (seen under overload: a charge went through with nothing to record it from).
 */
export async function saveChargeSnapshot(idempotencyId: string, kind: ChargeSnapshotKind, churchId: string, data: object): Promise<void> {
  const json = JSON.parse(JSON.stringify(data));
  for (let attempt = 0; ; attempt++) {
    try {
      await prisma.chargeSnapshot.upsert({
        where: { idempotencyId },
        create: { idempotencyId, kind, churchId, data: json },
        update: { kind, data: json },
      });
      return;
    } catch (err) {
      if (attempt >= RETRY_AFTER_MS.length) {
        console.error("Failed to save charge snapshot; the charge is not being requested:", err);
        throw new ChargeNotSavedError(err);
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS[attempt]));
    }
  }
}

export async function loadChargeSnapshot<T>(idempotencyId: string): Promise<{ kind: ChargeSnapshotKind; data: T } | null> {
  try {
    const row = await prisma.chargeSnapshot.findUnique({ where: { idempotencyId } });
    return row ? { kind: row.kind as ChargeSnapshotKind, data: row.data as T } : null;
  } catch (err) {
    console.error("Failed to load charge snapshot:", err);
    return null;
  }
}
