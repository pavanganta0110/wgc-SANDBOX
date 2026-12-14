import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAudience, loadAudience } from "@/lib/announcements/audiences";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** Who this campaign would enroll right now: the count to confirm, and the people. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    const s = await prisma.emailSequence.findUnique({ where: { id }, select: { audience: true } });
    if (!s || !isAudience(s.audience)) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    const people = await loadAudience(s.audience);
    return NextResponse.json({ count: people.length, people: people.slice(0, 200).map((p) => ({ email: p.email, name: p.name, organizationName: p.organizationName })) });
  } catch (err) {
    return errorResponse(err);
  }
}
