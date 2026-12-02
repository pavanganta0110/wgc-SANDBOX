import { NextResponse } from "next/server";
import { runGivingProbe, applyGivingProbeResult, type GivingProbeResult } from "@/lib/monitoring/givingProbe";

/**
 * Public uptime endpoint for an EXTERNAL pinger (UptimeRobot / Better Stack).
 * Our own Vercel plan only allows once-a-day crons, and a monitor that lives
 * inside the app can't report that the app (or its database) is down — an
 * outside pinger can. Point it at this URL every 1–5 minutes and alert on
 * any non-200.
 *
 *   200 {"ok":true}   a donor could load a giving page
 *   503 {"ok":false}  they could not (the pinger's own alerting takes over,
 *                     independently of our database and email)
 *
 * Also feeds System Health: a failure opens a CRITICAL incident, a pass lets
 * the incident engine auto-resolve. No secrets, no org data, no Finix calls,
 * and the response never includes the underlying error. Results are cached
 * for 20s per instance so repeated hits can't load the database.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const CACHE_MS = 20_000;
let cached: { at: number; result: GivingProbeResult } | null = null;
let inflight: Promise<GivingProbeResult> | null = null;

async function probeWithCache(): Promise<GivingProbeResult> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.result;
  if (inflight) return inflight;
  inflight = (async () => {
    const result = await runGivingProbe();
    await applyGivingProbeResult(result);
    cached = { at: Date.now(), result };
    return result;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

export async function GET() {
  const result = await probeWithCache();
  return NextResponse.json({ ok: result.ok, checkedAt: result.checkedAt.toISOString() }, { status: result.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
