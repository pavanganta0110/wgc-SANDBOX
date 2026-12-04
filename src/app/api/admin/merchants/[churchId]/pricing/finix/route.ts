import { NextResponse } from "next/server";
import { requirePricingAdmin } from "@/lib/auth/requirePricingAdmin";
import { isAuthError } from "@/lib/auth/errors";
import { createAuditLog } from "@/lib/audit";
import { FEE_PROFILE_ID } from "@/lib/finix/recurringFeeProfile";
import { previewFinixUpdate, updateFinixNow } from "@/lib/giving/merchantPricing";

/**
 * "check" reads what Finix charges for recurring payments and what the current
 * rates would change; "apply" makes that change, after the person confirms it.
 */
export async function POST(req: Request, { params }: { params: Promise<{ churchId: string }> }) {
  const { churchId } = await params;
  try {
    const session = await requirePricingAdmin();
    const body = await req.json().catch(() => null);
    const baseFeeProfileId = typeof body?.baseFeeProfileId === "string" ? body.baseFeeProfileId.trim() : "";
    if (baseFeeProfileId && !FEE_PROFILE_ID.test(baseFeeProfileId)) return NextResponse.json({ error: "That is not a Finix fee profile ID." }, { status: 400 });

    if (body?.action === "check") {
      const plan = await previewFinixUpdate(churchId, baseFeeProfileId);
      return NextResponse.json({ sourceFeeProfileId: plan.sourceFeeProfileId, ownFeeProfile: plan.ownFeeProfile, changes: plan.changes, upToDate: plan.upToDate, raises: plan.raises, blocked: plan.blocked });
    }
    if (body?.action !== "apply" || body.confirm !== true) return NextResponse.json({ error: "Confirm the change first." }, { status: 400 });
    const result = await updateFinixNow({ churchId, baseFeeProfileId, noticeGiven: body.noticeGiven === true, expected: body.expected });
    await createAuditLog({ action: "ADMIN_FINIX_FEE_PROFILE_ATTACHED", actorEmail: session.email, metadata: { churchId, ...result, noticeGiven: body.noticeGiven === true } });
    return NextResponse.json(result);
  } catch (err) {
    if (isAuthError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error(`Finix pricing ${churchId} failed:`, err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Finix update failed" }, { status: 400 });
  }
}
