/** Failures where the email provider refused the send for being over a limit: nothing went out. */
export const LIMIT_REFUSALS = ["rate_limit_exceeded", "daily_quota_exceeded", "monthly_quota_exceeded"];

/** The provider answered with its own server error. */
export const PROVIDER_ERRORS = ["internal_server_error", "application_error"];
/** The provider could not be reached at all: the email may or may not have gone, so it is not sent again. */
const NO_ANSWER = "application_error: Unable to fetch";

/** Prisma filter for stored failures worth sending again. */
export function retryableFailureWhere() {
  return {
    OR: [...LIMIT_REFUSALS, ...PROVIDER_ERRORS].map((name) => ({ failureReason: { startsWith: name } })),
    NOT: { failureReason: { startsWith: NO_ANSWER } },
  };
}

/** "name: message" for a provider error, so a stored failure says what kind it was. */
export function describeSendFailure(error: unknown): string {
  const e = error as { name?: string; message?: string } | string | null | undefined;
  if (!e) return "Email send failed";
  if (typeof e === "string") return e;
  return [e.name, e.message].filter(Boolean).join(": ") || "Email send failed";
}

/** At most this many resends per interval: under the provider's 10 requests per second, leaving room for live email. */
const PER_INTERVAL = 4;
const INTERVAL_MS = 1_000;

/** Works through `items` at the resend pace until the deadline. */
export async function paced<T>(items: T[], deadline: number, work: (item: T) => Promise<void>, intervalMs: number = INTERVAL_MS): Promise<void> {
  for (let i = 0; i < items.length && Date.now() < deadline; i += PER_INTERVAL) {
    const started = Date.now();
    await Promise.all(items.slice(i, i + PER_INTERVAL).map(work));
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, intervalMs - (Date.now() - started))));
  }
}
