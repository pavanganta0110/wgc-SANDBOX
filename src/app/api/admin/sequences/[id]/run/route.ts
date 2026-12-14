import { NextResponse } from "next/server";
import { runDueSends } from "@/lib/announcements/sequences";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** Sends this campaign's due emails now (small batch; the page calls again while `more`). The daily job does the same. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    if (auth.session.role !== "wgc_super_admin") return NextResponse.json({ error: "Only a WGC super admin can send." }, { status: 403 });
    const { id } = await params;
    return NextResponse.json(await runDueSends(5, id));
  } catch (err) {
    return errorResponse(err);
  }
}
