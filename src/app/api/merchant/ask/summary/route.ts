import { NextResponse } from "next/server";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { requirePermission } from "@/lib/auth/permissions";
import { isAuthError } from "@/lib/auth/errors";
import { isAiChatEnabled } from "@/lib/ai/chat";
import { dailySummary } from "@/lib/ai/dailySummary";
import { hasAskAddon } from "@/lib/billing/aiAddon";
import { loadEmbeddedMenu } from "@/lib/ai/embeddedMenuForChat";

/** GET: the cards shown when the assistant opens. The organization comes from the session. */
export async function GET() {
  if (!isAiChatEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  let auth;
  try {
    auth = await requireMerchantSession();
    requirePermission(auth, "canViewDonors");
  } catch (err) {
    if (isAuthError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  if (!(await hasAskAddon(auth.churchId))) return NextResponse.json({ error: "Add Ask WGC in Billing to use the assistant." }, { status: 402 });
  return NextResponse.json({ cards: await dailySummary(auth, await loadEmbeddedMenu(auth)) }, { headers: { "Cache-Control": "no-store" } });
}
