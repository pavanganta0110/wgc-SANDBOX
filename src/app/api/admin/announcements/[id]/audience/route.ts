import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAudience, loadAudience } from "@/lib/announcements/audiences";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** Who this announcement would go to right now: the count to confirm, and the people, so nothing is a surprise. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    const a = await prisma.announcement.findUnique({ where: { id }, select: { audience: true } });
    if (!a || !isAudience(a.audience)) return NextResponse.json({ error: "Announcement not found." }, { status: 404 });
    const people = await loadAudience(a.audience);
    return NextResponse.json({ count: people.length, people: people.slice(0, 200).map((p) => ({ email: p.email, name: p.name, organizationName: p.organizationName })) });
  } catch (err) {
    return errorResponse(err);
  }
}
