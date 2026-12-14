import { NextResponse } from "next/server";
import { startSequence } from "@/lib/announcements/sequences";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** POST {expectedCount} starts the campaign (super admin only). Emails then go out on their own as each day comes due. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    if (auth.session.role !== "wgc_super_admin") return NextResponse.json({ error: "Only a WGC super admin can start a campaign." }, { status: 403 });
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as { expectedCount?: unknown };
    if (typeof body.expectedCount !== "number" || !Number.isInteger(body.expectedCount)) return NextResponse.json({ error: "Confirm how many people it goes to first." }, { status: 400 });
    await startSequence(id, body.expectedCount);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
