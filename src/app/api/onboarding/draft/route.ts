import { NextResponse } from "next/server";
import { saveApplicationDraft } from "@/lib/onboarding/applicationDrafts";
import { hasPassedOnboardingCaptcha } from "@/lib/onboarding/captchaCookie";
import { checkMerchantAuthRateLimit } from "@/lib/auth/merchantAuthRateLimit";

/**
 * Saves a half-filled application. Public, but only after the CAPTCHA: a saved email address
 * later receives a reminder, so bots must not be able to add them.
 */
export async function POST(req: Request) {
  if (!(await hasPassedOnboardingCaptcha())) {
    return NextResponse.json({ error: "CAPTCHA required" }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  // Updates are frequent while someone types; creating new drafts is what needs limiting.
  if (!body.token) {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    if (!checkMerchantAuthRateLimit(`onboarding-draft:${ip}`)) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }
  }

  try {
    const token = await saveApplicationDraft(body);
    return NextResponse.json({ token });
  } catch (err) {
    console.error("ONBOARDING_DRAFT_SAVE_FAILED", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Could not save" }, { status: 500 });
  }
}
