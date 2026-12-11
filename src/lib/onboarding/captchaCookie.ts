import crypto from "crypto";
import { cookies } from "next/headers";

/** Whether this visitor passed the CAPTCHA on step 1 (cookie set by /api/onboarding/verify-captcha). */
export async function hasPassedOnboardingCaptcha(): Promise<boolean> {
  const secret = process.env.RECAPTCHA_SECRET_KEY;
  if (!secret) return true;
  const value = (await cookies()).get("wgc_onboarding_captcha")?.value;
  if (!value) return false;
  const params = new URLSearchParams(value);
  const sig = params.get("sig") ?? "";
  params.delete("sig");
  const expected = crypto.createHmac("sha256", secret).update(params.toString()).digest("hex");
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  return Date.now() - Number(params.get("ts") || 0) <= 7200 * 1000;
}
