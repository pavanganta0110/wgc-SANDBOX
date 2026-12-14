import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendAnnouncementChunk, startAnnouncement } from "@/lib/announcements/send";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/**
 * POST {start: true, expectedCount} starts the send (super admin only) and sends the first batch; POST {} sends the
 * next batch of one already started. The browser keeps calling until done. The audience is fixed at start.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as { start?: unknown; expectedCount?: unknown };
    if (body.start === true) {
      if (auth.session.role !== "wgc_super_admin") return NextResponse.json({ error: "Only a WGC super admin can send an announcement." }, { status: 403 });
      if (typeof body.expectedCount !== "number" || !Number.isInteger(body.expectedCount)) return NextResponse.json({ error: "Confirm how many people it goes to first." }, { status: 400 });
      await startAnnouncement(id, auth.session.email, body.expectedCount);
    }
    const result = await sendAnnouncementChunk(id);
    const total = await prisma.announcementRecipient.count({ where: { announcementId: id } });
    return NextResponse.json({ ...result, total });
  } catch (err) {
    return errorResponse(err);
  }
}
