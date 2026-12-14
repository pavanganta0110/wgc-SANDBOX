import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** POST {paused: boolean}: stops or resumes a started campaign (super admin only). Nothing is lost while paused. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    if (auth.session.role !== "wgc_super_admin") return NextResponse.json({ error: "Only a WGC super admin can pause a campaign." }, { status: 403 });
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as { paused?: unknown };
    const paused = body.paused === true;
    const r = await prisma.emailSequence.updateMany({ where: { id, status: paused ? "ACTIVE" : "PAUSED" }, data: { status: paused ? "PAUSED" : "ACTIVE" } });
    if (r.count !== 1) return NextResponse.json({ error: paused ? "Only a running campaign can be paused." : "Only a paused campaign can be resumed." }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
