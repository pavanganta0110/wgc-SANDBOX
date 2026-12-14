import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** Each person in a started campaign: where they are, and how each email ended. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    const [steps, rows] = await Promise.all([
      prisma.emailSequenceStep.findMany({ where: { sequenceId: id }, orderBy: { position: "asc" }, select: { id: true, position: true, delayDays: true, subject: true } }),
      prisma.emailSequenceEnrollment.findMany({
        where: { sequenceId: id },
        orderBy: { enrolledAt: "asc" },
        take: 5000,
        select: { email: true, organizationName: true, status: true, stopReason: true, enrolledAt: true, sends: { select: { stepId: true, status: true, error: true, sentAt: true } } },
      }),
    ]);
    return NextResponse.json({ steps, enrollments: rows });
  } catch (err) {
    return errorResponse(err);
  }
}
