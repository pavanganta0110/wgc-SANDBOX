import { NextResponse } from "next/server";
import { sendTestAnnouncement } from "@/lib/announcements/send";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** Sends the draft to the signed-in admin's own email only, marked [TEST]. Never to anyone else. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    await sendTestAnnouncement(id, auth.session.email, auth.session.name);
    return NextResponse.json({ ok: true, sentTo: auth.session.email });
  } catch (err) {
    return errorResponse(err);
  }
}
