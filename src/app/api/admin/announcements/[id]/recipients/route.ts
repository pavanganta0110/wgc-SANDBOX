import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** Who a started announcement went to and how each send ended. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    const recipients = await prisma.announcementRecipient.findMany({
      where: { announcementId: id },
      orderBy: { createdAt: "asc" },
      take: 5000,
      select: { email: true, organizationName: true, status: true, error: true },
    });
    return NextResponse.json({ recipients });
  } catch (err) {
    return errorResponse(err);
  }
}
