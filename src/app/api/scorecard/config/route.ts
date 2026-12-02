import { NextResponse } from "next/server";
import { scorecardConfig } from "@/lib/scorecard/config";

/**
 * What the scorecard pages need to know that differs between the sandbox and live: the slug of the giving link that
 * takes the $100, and the ad pixel. Public, and nothing secret: both are visible in the pages that use them.
 */
export async function GET() {
  const { givingLinkSlug, metaPixelId, pixelConsent } = scorecardConfig();
  return NextResponse.json({ givingLinkSlug, metaPixelId, pixelConsent }, { headers: { "cache-control": "no-store" } });
}
