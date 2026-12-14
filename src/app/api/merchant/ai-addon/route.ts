import { NextResponse } from "next/server";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { hasPermission } from "@/lib/auth/permissions";
import { isAuthError } from "@/lib/auth/errors";
import { isAiChatEnabled } from "@/lib/ai/chat";
import { AiAddonError, cancelAskAddon, saveAskAddonCard, subscribeToAskAddon } from "@/lib/billing/aiAddon";

/** POST {agreed: true} adds the Ask WGC add-on; DELETE cancels it. The organization comes from the session. */
async function handle(permission: Parameters<typeof hasPermission>[1], action: typeof subscribeToAskAddon) {
  if (!isAiChatEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  let auth;
  try {
    auth = await requireMerchantSession();
  } catch (err) {
    if (isAuthError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  // WGC staff viewing an organization must never start or stop its charges.
  if (auth.impersonation) return NextResponse.json({ error: "Only the organization can change its own add-ons." }, { status: 403 });
  if (!hasPermission(auth, permission)) return NextResponse.json({ error: "Only the organization owner can change this." }, { status: 403 });

  try {
    await action({ organizationId: auth.churchId, userId: auth.userId, email: auth.email });
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof AiAddonError) return NextResponse.json({ error: err.message }, { status: 402 });
    console.error("ai add-on change failed:", err);
    return NextResponse.json({ error: "Something went wrong. Please try again or contact support@wgcpayments.com." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { agreed?: unknown; cardToken?: unknown } | null;
  // POST {cardToken}: the owner adds the card (tokenized by Finix in the browser) that the add-on will charge.
  if (typeof body?.cardToken === "string" && body.cardToken) {
    const token = body.cardToken;
    return handle("canManageSubscription", (actor) => saveAskAddonCard({ ...actor, token }));
  }
  if (body?.agreed !== true) return NextResponse.json({ error: "Please agree to the monthly charge and terms first." }, { status: 400 });
  return handle("canManageSubscription", subscribeToAskAddon);
}

export async function DELETE() {
  return handle("canCancelSubscription", cancelAskAddon);
}
