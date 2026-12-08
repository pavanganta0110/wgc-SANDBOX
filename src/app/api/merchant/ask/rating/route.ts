import { NextResponse } from "next/server";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { requirePermission } from "@/lib/auth/permissions";
import { isAuthError } from "@/lib/auth/errors";
import { isAiChatEnabled } from "@/lib/ai/chat";
import { rateAnswer } from "@/lib/ai/rating";

/** POST {id, rating: "up" | "down"}: marks one of the signed-in user's own answers. */
export async function POST(req: Request) {
  if (!isAiChatEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });

  let auth;
  try {
    auth = await requireMerchantSession();
    requirePermission(auth, "canViewDonors");
  } catch (err) {
    if (isAuthError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }

  const body = (await req.json().catch(() => null)) as { id?: unknown; rating?: unknown } | null;
  const { id, rating } = body ?? {};
  if (typeof id !== "string" || !id || (rating !== "up" && rating !== "down")) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  return (await rateAnswer(auth, id, rating)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
