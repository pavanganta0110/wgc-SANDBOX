import { NextResponse } from "next/server";
import { isAiChatEnabled } from "@/lib/ai/chat";
import { loadEmbeddedMenu } from "@/lib/ai/embeddedMenuForChat";
import { searchMentions } from "@/lib/ai/mentions";
import { isAuthError } from "@/lib/auth/errors";
import { requirePermission } from "@/lib/auth/permissions";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";

/** GET ?q= : names for the "@" picker. No AI call. */
export async function GET(req: Request) {
  if (!isAiChatEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  let auth;
  try {
    auth = await requireMerchantSession();
    requirePermission(auth, "canViewDonors");
  } catch (err) {
    if (isAuthError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  const items = await searchMentions(auth, await loadEmbeddedMenu(auth), new URL(req.url).searchParams.get("q") ?? "");
  return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
}
