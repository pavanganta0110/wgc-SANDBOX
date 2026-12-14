import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAudience } from "@/lib/announcements/audiences";
import { adminOrResponse, errorResponse, MAX_BODY, MAX_SUBJECT } from "@/lib/announcements/adminRoute";

/** PATCH edits a draft; DELETE removes one. Only a draft can change: once started, what was sent stays as it was. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const data: { subject?: string; bodyText?: string; audience?: string } = {};
    if (typeof body.subject === "string") data.subject = body.subject.trim().slice(0, MAX_SUBJECT);
    if (typeof body.bodyText === "string") data.bodyText = body.bodyText.slice(0, MAX_BODY);
    if (body.audience !== undefined) {
      if (!isAudience(body.audience)) return NextResponse.json({ error: "Choose a valid audience." }, { status: 400 });
      data.audience = body.audience;
    }
    const result = await prisma.announcement.updateMany({ where: { id, status: "DRAFT" }, data });
    if (result.count !== 1) return NextResponse.json({ error: "Only a draft can be changed." }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    const result = await prisma.announcement.deleteMany({ where: { id, status: "DRAFT" } });
    if (result.count !== 1) return NextResponse.json({ error: "Only a draft can be deleted." }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
