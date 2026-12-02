import { prisma } from "@/lib/prisma";
import { loadPublicGivingPageData } from "@/lib/givingLinks/loadPublicGivingPageData";
import { redactSensitiveData } from "@/lib/utils/errorNormalizer";
import { upsertIncident, maybeResolveIncident } from "./incidentEngine";

/**
 * Active giving-page probe — the piece System Health was missing.
 *
 * Everything else in src/lib/monitoring is passive: it only learns about a
 * problem when a real request fails and happens to be logged. A quiet hour
 * therefore looks identical to a healthy hour, which is how an incident was
 * auto-"recovered" at 3:18 PM while the giving form was still broken (nobody
 * had loaded it in the previous 15 minutes). This probe asks the question
 * directly, on a schedule: "can a donor load a giving page right now?"
 *
 * It runs the SAME loader the hosted giving page and the embed API use
 * (loadPublicGivingPageData: giving link + church + pricing + verification),
 * for a couple of real active links, so a missing column, a dead database or
 * an exhausted connection pool all surface here exactly as they would for a
 * donor. It never touches Finix and never creates a payment.
 *
 * What counts as a failure: an exception, or a hang past the per-check
 * timeout. A page that legitimately returns "not found" / "not accepting
 * gifts" is a business state, not an outage, so it is NOT a failure.
 */

export const GIVING_PROBE_FINGERPRINT = "Giving Form:down";
const PROBE_LINK_COUNT = 2;
const ATTEMPT_TIMEOUT_MS = 8000;
const RETRY_DELAY_MS = 2000;

/** Same list incidentEngine.ts gates on (duplicated there to avoid a circular import) — the passive WGC API / Supabase incidents the probe may resolve. */
const PROBE_GATED_SERVICES = ["WGC API", "Supabase"] as const;

export interface GivingProbeResult {
  ok: boolean;
  checkedAt: Date;
  linksChecked: number;
  attempts: number;
  /** Redacted, truncated cause — for the incident description only, never returned publicly. */
  error?: string;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`giving probe timed out after ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

async function probeOnce(): Promise<{ linksChecked: number }> {
  const links = await prisma.givingLink.findMany({
    where: { status: "ACTIVE" },
    select: { publicSlug: true },
    orderBy: { updatedAt: "desc" },
    take: PROBE_LINK_COUNT,
  });
  // No active links at all still proves the database answers; it just means
  // there is no page to load.
  for (const link of links) {
    await loadPublicGivingPageData(link.publicSlug);
  }
  return { linksChecked: links.length };
}

/**
 * Runs the probe, retrying once after a short pause. A single transient blip
 * (a cold start, one dropped connection) must never page us — two failures a
 * couple of seconds apart is a real problem.
 */
export async function runGivingProbe(options: { retryDelayMs?: number; attemptTimeoutMs?: number } = {}): Promise<GivingProbeResult> {
  const retryDelayMs = options.retryDelayMs ?? RETRY_DELAY_MS;
  const attemptTimeoutMs = options.attemptTimeoutMs ?? ATTEMPT_TIMEOUT_MS;
  let lastError: unknown;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { linksChecked } = await withTimeout(probeOnce(), attemptTimeoutMs);
      return { ok: true, checkedAt: new Date(), linksChecked, attempts: attempt };
    } catch (err) {
      lastError = err;
      if (attempt === 1) await new Promise((r) => setTimeout(r, retryDelayMs));
    }
  }

  const raw = lastError instanceof Error ? lastError.message : String(lastError);
  return { ok: false, checkedAt: new Date(), linksChecked: 0, attempts: 2, error: String(redactSensitiveData(raw)).replace(/\s+/g, " ").trim().slice(0, 300) };
}

/**
 * Turns a probe result into incident state. Failure opens (or refreshes) a
 * CRITICAL "Giving Page Not Loading" incident, which alerts through the
 * existing alert engine. A pass resolves it — and also resolves any passive
 * WGC API / Supabase incident, but only once that incident has also been quiet
 * for the normal stability window (maybeResolveIncident enforces that).
 * Never throws.
 */
export async function applyGivingProbeResult(result: GivingProbeResult): Promise<void> {
  try {
    if (!result.ok) {
      await upsertIncident({
        fingerprint: GIVING_PROBE_FINGERPRINT,
        title: "Giving Page Not Loading",
        description: `Active probe could not load a giving page after ${result.attempts} attempts: ${result.error ?? "unknown error"}`,
        service: "Giving Form",
        severity: "CRITICAL",
        occurrenceCount: 1,
        affectedMerchantCount: 0,
      });
      return;
    }
    await maybeResolveIncident(GIVING_PROBE_FINGERPRINT, true);
    for (const service of PROBE_GATED_SERVICES) {
      await maybeResolveIncident(`${service}:degraded`, true);
    }
  } catch (err) {
    console.error("[applyGivingProbeResult] failed:", err);
  }
}
