/**
 * Best-effort in-memory rate limiter for public endpoints (same pattern as
 * src/lib/auth/adminAuthRateLimit.ts). Process-local: it resets per serverless
 * instance.
 *
 * A whole congregation gives from one Wi-Fi address, so the limit per address is
 * high. What marks card testing is refusals, so those are limited separately.
 */
const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 30;
export const MAX_GIFTS_PER_ADDRESS = 600;
const REFUSAL_WINDOW_MS = 10 * 60_000;
export const MAX_REFUSALS_PER_ADDRESS = 30;

const attempts = new Map<string, number[]>();
const refusals = new Map<string, number[]>();

const recent = (map: Map<string, number[]>, key: string, windowMs: number) => (map.get(key) ?? []).filter((t) => t > Date.now() - windowMs);

export function checkDonationRateLimit(key: string, max: number = MAX_ATTEMPTS): boolean {
  const list = recent(attempts, key, WINDOW_MS);
  const allowed = list.length < max;
  if (allowed) list.push(Date.now());
  attempts.set(key, list);
  return allowed;
}

export function recordDonationRefusal(key: string): void {
  refusals.set(key, [...recent(refusals, key, REFUSAL_WINDOW_MS), Date.now()]);
}

export function tooManyDonationRefusals(key: string): boolean {
  return recent(refusals, key, REFUSAL_WINDOW_MS).length >= MAX_REFUSALS_PER_ADDRESS;
}
