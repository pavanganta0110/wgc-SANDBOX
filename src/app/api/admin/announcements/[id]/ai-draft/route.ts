import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { draftAnnouncement } from "@/lib/announcements/aiDraft";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** POST {brief} returns a suggested {subject, bodyText}. Nothing is saved or sent: the admin reads and edits it first. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    const a = await prisma.announcement.findUnique({ where: { id }, select: { status: true } });
    if (!a || a.status !== "DRAFT") return NextResponse.json({ error: "Only a draft can be written." }, { status: 409 });
    const body = (await req.json().catch(() => ({}))) as { brief?: unknown; subject?: unknown; bodyText?: unknown };
    const current = typeof body.bodyText === "string" || typeof body.subject === "string" ? { subject: String(body.subject ?? ""), bodyText: String(body.bodyText ?? "") } : undefined;
    const draft = await draftAnnouncement(typeof body.brief === "string" ? body.brief : "", current);
    return NextResponse.json(draft);
  } catch (err) {
    return errorResponse(err);
  }
}
