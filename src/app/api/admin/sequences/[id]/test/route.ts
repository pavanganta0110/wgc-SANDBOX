import { NextResponse } from "next/server";
import { sendTestSequence } from "@/lib/announcements/sequences";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** Sends every email of the draft to the signed-in admin only, marked [TEST], with no waiting. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    await sendTestSequence(id, auth.session.email, auth.session.name);
    return NextResponse.json({ ok: true, sentTo: auth.session.email });
  } catch (err) {
    return errorResponse(err);
  }
}
