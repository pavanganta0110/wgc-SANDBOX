import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** POST creates an empty draft campaign with one email. Nothing is sent. */
export async function POST() {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const row = await prisma.emailSequence.create({
      data: { name: "Untitled campaign", audience: "OWNERS_ALL", createdByEmail: auth.session.email, steps: { create: [{ position: 0, delayDays: 0, subject: "", bodyText: "" }] } },
    });
    return NextResponse.json({ id: row.id }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
