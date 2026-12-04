import { NextResponse } from "next/server";
import { requirePricingAdmin } from "@/lib/auth/requirePricingAdmin";
import { isAuthError } from "@/lib/auth/errors";
import { createAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { FEE_PROFILE_ID } from "@/lib/finix/recurringFeeProfile";
import { parseFeeRates } from "@/lib/giving/feeRates";
import { cancelScheduledPricing, PricingError, saveMerchantPricing, syncRecurringPriceToFinix } from "@/lib/giving/merchantPricing";

type Params = { params: Promise<{ churchId: string }> };

/** Saves new rates for one organization (churchId is the admin's chosen record, checked to exist). */
export async function POST(req: Request, { params }: Params) {
  const { churchId } = await params;
  try {
    const session = await requirePricingAdmin();
    const body = await req.json().catch(() => null);
    if (body?.confirm !== true) return NextResponse.json({ error: "Confirm the change first." }, { status: 400 });
    const parsed = parseFeeRates(body.rates);
    if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const baseFeeProfileId = typeof body.baseFeeProfileId === "string" ? body.baseFeeProfileId.trim() : "";
    if (baseFeeProfileId && !FEE_PROFILE_ID.test(baseFeeProfileId)) return NextResponse.json({ error: "That is not a Finix fee profile ID." }, { status: 400 });
    const church = await prisma.church.findUnique({ where: { id: churchId }, select: { id: true } });
    if (!church) return NextResponse.json({ error: "Organization not found" }, { status: 404 });

    const row = await saveMerchantPricing({
      churchId,
      rates: parsed.rates,
      effectiveDate: typeof body.effectiveDate === "string" ? body.effectiveDate : null,
      note: typeof body.note === "string" ? body.note : null,
      baseFeeProfileId,
      actor: { userId: session.userId, email: session.email },
    });
    await createAuditLog({ action: "ADMIN_PRICING_SAVED", actorEmail: session.email, metadata: { churchId, pricingId: row.id, rates: parsed.rates, effectiveAt: row.effectiveAt.toISOString() } });
    // A change that starts now reaches Finix now; a later one is picked up by the daily job.
    const finix = row.effectiveAt <= new Date() ? await syncRecurringPriceToFinix(churchId) : null;
    return NextResponse.json({ id: row.id, effectiveAt: row.effectiveAt, finix });
  } catch (err) {
    if (isAuthError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    if (err instanceof PricingError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}

/** Cancels a change that has not started yet. */
export async function DELETE(_req: Request, { params }: Params) {
  const { churchId } = await params;
  try {
    const session = await requirePricingAdmin();
    const cancelled = await cancelScheduledPricing(churchId);
    if (cancelled) await createAuditLog({ action: "ADMIN_PRICING_SCHEDULE_CANCELLED", actorEmail: session.email, metadata: { churchId } });
    return NextResponse.json({ cancelled });
  } catch (err) {
    if (isAuthError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
