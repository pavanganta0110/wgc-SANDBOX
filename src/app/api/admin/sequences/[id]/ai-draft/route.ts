import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { draftAnnouncement } from "@/lib/announcements/aiDraft";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** POST {brief, subject?, bodyText?} returns a suggested {subject, bodyText} for one email. Nothing is saved or sent. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    const s = await prisma.emailSequence.findUnique({ where: { id }, select: { status: true } });
    if (!s || s.status !== "DRAFT") return NextResponse.json({ error: "Only a draft can be written." }, { status: 409 });
    const body = (await req.json().catch(() => ({}))) as { brief?: unknown; subject?: unknown; bodyText?: unknown };
    const current = typeof body.bodyText === "string" || typeof body.subject === "string" ? { subject: String(body.subject ?? ""), bodyText: String(body.bodyText ?? "") } : undefined;
    return NextResponse.json(await draftAnnouncement(typeof body.brief === "string" ? body.brief : "", current));
  } catch (err) {
    return errorResponse(err);
  }
}
