import { NextResponse } from "next/server";
import crypto from "crypto";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { sendWgcEmail } from "@/lib/email";
import { checkMerchantAuthRateLimit } from "@/lib/auth/merchantAuthRateLimit";
import { normalizeMerchantRole } from "@/lib/auth/roles";
import { findUserByEmail } from "@/lib/auth/findUserByEmail";

const GENERIC_MESSAGE =
  "If an account exists for that email, we've sent a link to reset your password.";

export async function POST(req: Request) {
  try {
    const { email } = await req.json();

    if (!email) {
      return NextResponse.json({ error: "Email is required." }, { status: 400 });
    }

    const headerList = await headers();
    const ip = headerList.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
    if (!checkMerchantAuthRateLimit(`merchant-forgot-password:${ip}`)) {
      return NextResponse.json({ error: "Too many attempts. Please try again in a minute." }, { status: 429 });
    }

    const user = await findUserByEmail(email);

    // Always respond the same way whether or not the account exists, so
    // this endpoint can't be used to enumerate registered emails.
    // Every merchant org role may reset (owner/admin/fundraiser/viewer plus
    // the legacy church_admin) — this used to compare against the literal
    // "church_admin", which silently excluded everyone migrated to the
    // normalized roles. wgc_admin/wgc_super_admin normalize to null and have
    // their own /api/admin/forgot-password. Disabled accounts are skipped
    // here rather than emailed a link /api/merchant/set-password would refuse.
    if (!user || !normalizeMerchantRole(user.role) || user.disabledAt) {
      return NextResponse.json({ success: true, message: GENERIC_MESSAGE });
    }

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 1);

    await prisma.user.update({
      where: { id: user.id },
      data: { setPasswordTokenHash: tokenHash, setPasswordTokenExpiresAt: expiresAt },
    });

    // Always use the canonical app URL — never trust the Origin request header
    // (an attacker could send Origin: https://evil.com to craft a phishing link).
    let appUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (!appUrl && process.env.VERCEL_URL) {
      appUrl = `https://${process.env.VERCEL_URL}`;
    }
    appUrl = appUrl || "http://localhost:3000";
    const resetLink = `${appUrl}/merchant/set-password/${rawToken}`;

    const subject = "Reset your WGC Payments password";
    const result = await sendWgcEmail({
      to: user.email,
      subject,
      title: "Reset your password",
      badgeText: "Action Required",
      badgeColor: "#0B5DBC",
      bodyHtml: `<p>We received a request to reset your WGC Payments dashboard password.</p>
                 <p><a href="${resetLink}">Set a new password</a></p>
                 <p>This link expires in 24 hours. If you didn't request this, you can safely ignore this email.</p>`,
    });

    // Recorded so support can see whether the email went out. The response
    // below stays the same either way. The link is a one-time credential, so
    // it is not stored. A logging failure must not fail the request.
    if (!result.success) console.error("Password reset email failed to send for user", user.id);
    await prisma.emailLog
      .create({
        data: {
          type: "PASSWORD_RESET",
          to: user.email,
          subject,
          status: result.success ? "SENT" : "FAILED",
          sentAt: result.success ? new Date() : null,
          error: result.success ? null : JSON.stringify(result.error ?? "unknown error").slice(0, 500),
          bodyHtml: "<p>Password reset email (link not stored).</p>",
        },
      })
      .catch((err) => console.error("Could not record password reset email:", err));

    return NextResponse.json({ success: true, message: GENERIC_MESSAGE });
  } catch (error) {
    console.error("Forgot password request failed:", error);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
