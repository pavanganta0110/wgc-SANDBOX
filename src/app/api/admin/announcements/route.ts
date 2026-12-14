import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAudience } from "@/lib/announcements/audiences";
import { adminOrResponse, errorResponse, MAX_BODY, MAX_SUBJECT } from "@/lib/announcements/adminRoute";

/** POST {subject, bodyText, audience} creates a draft. Nothing is sent. */
export async function POST(req: Request) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const subject = typeof body.subject === "string" ? body.subject.trim().slice(0, MAX_SUBJECT) : "";
    const bodyText = typeof body.bodyText === "string" ? body.bodyText.slice(0, MAX_BODY) : "";
    const audience = isAudience(body.audience) ? body.audience : "OWNERS_ALL";
    const row = await prisma.announcement.create({ data: { subject: subject || "Untitled announcement", bodyText, audience, createdByEmail: auth.session.email } });
    return NextResponse.json({ id: row.id }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
