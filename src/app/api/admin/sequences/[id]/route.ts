import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAudience } from "@/lib/announcements/audiences";
import { cleanSteps, isStopRule } from "@/lib/announcements/sequences";
import { adminOrResponse, errorResponse } from "@/lib/announcements/adminRoute";

/** PATCH replaces a draft's settings and emails; DELETE removes a draft. Once started, a campaign's emails do not change. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await adminOrResponse();
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const data: { name?: string; audience?: string; stopWhen?: string } = {};
    if (typeof body.name === "string") data.name = body.name.trim().slice(0, 120) || "Untitled campaign";
    if (body.audience !== undefined) {
      if (!isAudience(body.audience)) return NextResponse.json({ error: "Choose a valid audience." }, { status: 400 });
      data.audience = body.audience;
    }
    if (body.stopWhen !== undefined) {
      if (!isStopRule(body.stopWhen)) return NextResponse.json({ error: "Choose a valid stop rule." }, { status: 400 });
      data.stopWhen = body.stopWhen;
    }
    const steps = body.steps === undefined ? null : cleanSteps(body.steps);
    if (steps && steps.length === 0) return NextResponse.json({ error: "A campaign needs at least one email." }, { status: 400 });

    const saved = await prisma.$transaction(async (tx) => {
      const claim = await tx.emailSequence.updateMany({ where: { id, status: "DRAFT" }, data });
      if (claim.count !== 1) return false;
      if (steps) {
        await tx.emailSequenceStep.deleteMany({ where: { sequenceId: id } });
        await tx.emailSequenceStep.createMany({ data: steps.map((s, position) => ({ sequenceId: id, position, ...s })) });
      }
      return true;
    });
    if (!saved) return NextResponse.json({ error: "Only a draft can be changed." }, { status: 409 });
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
    const result = await prisma.emailSequence.deleteMany({ where: { id, status: "DRAFT" } });
    if (result.count !== 1) return NextResponse.json({ error: "Only a draft can be deleted." }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
