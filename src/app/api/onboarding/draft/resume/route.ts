import { NextResponse } from "next/server";
import { loadApplicationDraft } from "@/lib/onboarding/applicationDrafts";
import { checkMerchantAuthRateLimit } from "@/lib/auth/merchantAuthRateLimit";

/** Returns a saved application to someone holding the token from their reminder email. */
export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkMerchantAuthRateLimit(`onboarding-resume:${ip}`)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }
  const body = await req.json().catch(() => null);
  const draft = await loadApplicationDraft(body?.token);
  if (!draft) return NextResponse.json({ error: "This link has expired or the application was already submitted." }, { status: 404 });
  return NextResponse.json({ draft });
}
