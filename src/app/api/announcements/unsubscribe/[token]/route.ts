import { NextResponse } from "next/server";
import { recordAnnouncementOptOut } from "@/lib/announcements/send";
import { checkDonationRateLimit } from "@/lib/giving/donationRateLimit";

/**
 * Public unsubscribe from WGC product email. The token is the recipient's own unguessable one, so it names exactly
 * one address and needs no login. POST serves both the confirm button and the mail-client one-click
 * List-Unsubscribe request; GET only redirects to the confirmation page (a mail scanner opening a link must never
 * unsubscribe anyone).
 */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  if (!checkDonationRateLimit(`announce-unsub:${ip}`)) return NextResponse.json({ success: false, error: "Too many attempts. Please try again in a moment." }, { status: 429 });
  if (!(await recordAnnouncementOptOut(token))) return NextResponse.json({ success: false, error: "This unsubscribe link isn't valid." }, { status: 404 });
  return NextResponse.json({ success: true });
}

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return NextResponse.redirect(new URL(`/announcements/unsubscribe/${encodeURIComponent(token)}`, req.url));
}
