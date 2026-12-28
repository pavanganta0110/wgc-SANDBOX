import { NextResponse } from "next/server";
import { resolveStaffStudentSelection, StudentSelectionError, type StudentSelection } from "@/lib/students/selection";
import { prisma } from "@/lib/prisma";
import { finixClient } from "@/lib/finix/client";
import { linkBankInstrumentToMerchant } from "@/lib/finix/linkInstrumentToMerchant";
import { needsBankVerification, BANK_VERIFICATION_REQUIRED_MESSAGE } from "@/lib/finix/bankVerification";
import { FEE_CALCULATION_VERSION } from "@/lib/giving/feeCalculator";
import { resolveWgcTransferFeeStrategy } from "@/lib/giving/serverFeeStrategy";
import { syncPaymentInstrument } from "@/lib/finix/sync/syncPaymentInstruments";
import { triggerPlanningCenterSync } from "@/lib/integrations/planningcenter/syncTrigger";
import { sendDonationReceipt, notifyMerchantOfNewDonation } from "@/lib/giving/generateReceipt";
import { sendPaymentFailedEmail } from "@/lib/giving/sendPaymentFailedEmail";
import { normalizeUSPhone, isValidEmail } from "@/lib/validation";
import { toSafeErrorResponse, toSafePaymentErrorResponse } from "@/lib/utils/errorNormalizer";
import { validateGoodsServicesInput, computeRecordedContributionAmountCents } from "@/lib/giving/goodsServices";
import { logDashboardAction } from "@/lib/dashboardAudit";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { isAuthError } from "@/lib/auth/errors";
import { resolveOrCreateDonor } from "@/lib/donors/resolveOrCreateDonor";
import { assertNonprofitApproved } from "@/lib/onboarding/nonprofitVerificationGuard";
import { resolvePaymentTerm } from "@/lib/settings/paymentMode";
import crypto from "crypto";
import { getFeeRates } from "@/lib/giving/merchantRates";
import { attemptBlocksNewCharge } from "@/lib/payments/transferOutcome";
import { chargeFailureResponse, confirmingPaymentResponse, isDefinitiveRefusal } from "@/lib/payments/chargeFailure";
import { ATTEMPT_KEY_TAG, saveChargeSnapshot } from "@/lib/payments/chargeSnapshot";
import { replyForEarlierAttempt } from "@/lib/payments/recoverAttempts";
import { recordGiftCharge, type GiftSnapshot } from "@/lib/giving/recordGiftCharge";

export async function POST(req: Request) {
  // Team-access Checkpoint 4C: migrated off getSession() to
  // requireMerchantSession() (which already fails closed for wgc_admin and
  // disabled users) — VIEWER remains explicitly blocked per the approved
  // Checkpoint 3 spec ("VIEWER cannot take payments").
  let auth;
  try {
    auth = await requireMerchantSession();
  } catch (err) {
    if (isAuthError(err)) return toSafeErrorResponse("You do not have permission to perform this action.", err.status);
    throw err;
  }
  if (auth.role === "viewer") {
    return toSafeErrorResponse("You do not have permission to perform this action.", 401);
  }

  try {
    await assertNonprofitApproved(auth.churchId);
  } catch (err: any) {
    return NextResponse.json({ error: "This organization is not currently approved to accept donations." }, { status: 403 });
  }

  // After a charge has been (or may have been) accepted, the user must never be told that nothing happened.
  let openAttemptId: string | null = null;
  let chargeRequested = false;

  try {
    const body = await req.json();
    const {
      token,
      donationAmountCents,
      coverFees,
      paymentMethod,
      fraudSessionId,
      clientAttemptId,
      donor,
      fundName,
      studentId: submittedStudentId,
      studentGivenFor: submittedStudentGivenFor,
      termLabel: submittedTermLabel,
      note,
      isAnonymous,
      goodsServicesProvided,
      goodsServicesDescription,
      goodsServicesFairMarketValueCents,
      goodsServicesInternalNote,
    } = body;

    if (!token || !donationAmountCents || donationAmountCents < 100) {
      return NextResponse.json({ error: "Invalid payment amount (minimum $1.00)" }, { status: 400 });
    }

    // Student Giving: which student (and term) this payment is credited to.
    // Validated against the session's church before anything is charged.
    let resolvedStudent: StudentSelection;
    try {
      resolvedStudent = await resolveStaffStudentSelection(auth.churchId, { studentId: submittedStudentId, givenFor: submittedStudentGivenFor });
    } catch (err) {
      if (err instanceof StudentSelectionError) return NextResponse.json({ error: err.message }, { status: 400 });
      throw err;
    }

    const goodsServicesValidation = validateGoodsServicesInput(
      {
        provided: Boolean(goodsServicesProvided),
        description: typeof goodsServicesDescription === "string" ? goodsServicesDescription : "",
        fairMarketValueCents: typeof goodsServicesFairMarketValueCents === "number" ? goodsServicesFairMarketValueCents : null,
      },
      donationAmountCents,
    );
    if (!goodsServicesValidation.valid) {
      return NextResponse.json({ error: "Please correct the goods/services information", fieldErrors: goodsServicesValidation.errors }, { status: 400 });
    }
    // Bank/ACH transfers never carry a fraud_session_id (Finix.Auth's callback
    // never fires for them) — same rule as /api/g/[slug]/donate.
    if (paymentMethod !== "bank" && !fraudSessionId) {
      return NextResponse.json({ error: "Missing fraud session" }, { status: 400 });
    }
    if (!clientAttemptId) {
      return NextResponse.json({ error: "Missing client attempt ID" }, { status: 400 });
    }
    if (!donor?.name || !donor?.email) {
      return NextResponse.json({ error: "Donor name and email are required" }, { status: 400 });
    }
    if (!isValidEmail(donor.email)) {
      return NextResponse.json({ error: "Please enter a valid email address" }, { status: 400 });
    }
    if (donor.phone) {
      const normalized = normalizeUSPhone(donor.phone);
      if (!normalized) {
        return NextResponse.json({ success: false, code: "VALIDATION_ERROR", message: "Please enter a valid U.S. phone number", retryable: true }, { status: 400 });
      }
      donor.phone = normalized;
    }

    const church = await prisma.church.findUnique({ where: { id: auth.churchId } });
    if (!church || !church.finixMerchantId) {
      return NextResponse.json({ success: false, code: "PAYMENT_CONFIGURATION_ERROR", message: "Organization is not set up to accept payments", retryable: false }, { status: 400 });
    }


    const existing = await prisma.paymentAttempt.findUnique({ where: { clientAttemptId } });
    // An attempt belonging to another organization is never read back or reused.
    if (existing && existing.churchId !== auth.churchId) return toSafeErrorResponse("This record could not be found.", 404);
    if (existing && attemptBlocksNewCharge(existing.status)) return replyForEarlierAttempt(existing);

    const method: "card" | "bank" = paymentMethod === "bank" ? "bank" : "card";

    // Create identity first
    const [firstName, ...rest] = String(donor.name).trim().split(" ");
    const lastName = rest.join(" ") || firstName;

    let identity;
    try {
      identity = await finixClient.createBuyerIdentity({
        entity: {
          first_name: firstName,
          last_name: lastName,
          email: donor.email,
          phone: donor.phone || undefined,
        },
      });
    } catch (err) {
      return toSafePaymentErrorResponse(err, "PAYMENT_FAILED", "Could not verify identity with processor. No charge was made.", true, { action: "createBuyerIdentity" });
    }
    const identityId = identity?.id;
    if (!identityId) {
      return toSafePaymentErrorResponse(new Error("Failed to create buyer identity"), "PAYMENT_FAILED", "Could not process identity. No charge was made.", true, { action: "createBuyerIdentity" });
    }

    let instrument;
    try {
      instrument = await finixClient.createPaymentInstrument({
        identity: identityId,
        token,
        type: "TOKEN",
      });
    } catch (err) {
      return toSafePaymentErrorResponse(err, "PAYMENT_FAILED", "Could not verify payment instrument with processor. No charge was made.", true, { action: "createPaymentInstrument" });
    }
    const instrumentId = instrument?.id;
    if (!instrumentId) {
      return toSafePaymentErrorResponse(new Error("Failed to create payment instrument"), "PAYMENT_FAILED", "Could not process payment instrument. No charge was made.", true, { action: "createPaymentInstrument" });
    }
    await linkBankInstrumentToMerchant({ instrument, merchantId: church.finixMerchantId, source: "take-payment" });
    if (needsBankVerification(instrument)) {
      return toSafePaymentErrorResponse(new Error("Bank account not verified"), "VALIDATION_ERROR", BANK_VERIFICATION_REQUIRED_MESSAGE, true, { action: "bankVerification" });
    }

    // Perform Fee Calculation
    let feeStrategy;
    try {
      feeStrategy = resolveWgcTransferFeeStrategy({
        donationAmountCents,
        paymentMethod: method === "bank" ? "ACH" : "CARD",
        // Finix's payment_instrument response has `brand` as a flat
        // top-level field, not nested under `card` — see the identical fix
        // in donate/route.ts. `instrument.card?.brand` always evaluated to
        // undefined, silently charging every Amex donor-covered payment at
        // the non-Amex fee rate.
        cardBrand: instrument.brand,
        donorCoversFee: coverFees,
        rates: await getFeeRates(church.id),
      });
    } catch (err) {
      return toSafePaymentErrorResponse(err, "PAYMENT_CONFIGURATION_ERROR", "Pricing configuration error for this organization.", true, { action: "resolveFeeStrategy" });
    }
    
    const totalCents = feeStrategy.amountToChargeCents;
    const feeCoveredCents = feeStrategy.supplementalFeeCents;

    const idempotencyId = existing?.idempotencyId ?? crypto.randomUUID();

    let attempt: { id: string };
    if (existing) {
      // Compare-and-set: of several retries of a failed attempt, only one may charge.
      const claimed = await prisma.paymentAttempt.updateMany({
        where: { id: existing.id, churchId: church.id, status: existing.status },
        data: { status: "PROCESSING", updatedAt: new Date(), feeCents: feeCoveredCents, totalCents },
      });
      if (claimed.count === 0) return confirmingPaymentResponse();
      attempt = existing;
    } else {
      try {
        attempt = await prisma.paymentAttempt.create({
          data: {
            churchId: church.id,
            adminUserId: auth.userId,
            clientAttemptId,
            idempotencyId,
            amountCents: donationAmountCents,
            feeCents: feeCoveredCents,
            totalCents,
            paymentMethodType: method === "card" ? "PAYMENT_CARD" : "BANK_ACCOUNT",
            fundName: fundName || null,
            note: note || null,
            isAnonymous: isAnonymous ?? false,
            fraudSessionId,
            status: "PROCESSING",
          },
        });
      } catch (err) {
        // A second submit of the same attempt arrived at the same moment.
        if ((err as { code?: string })?.code === "P2002") return confirmingPaymentResponse();
        throw err;
      }
    }
    openAttemptId = attempt.id;

    const donorRecord = await resolveOrCreateDonor({
      churchId: church.id,
      finixIdentityId: identityId,
      name: donor.name,
      email: donor.email,
      phone: donor.phone || null,
    });

    try {
      await syncPaymentInstrument(instrumentId, { churchId: church.id, donorId: donorRecord.id });
    } catch (err) {
      console.error("Failed to snapshot payment instrument for admin payment:", err);
    }

    const transferPayload: any = {
      merchant: church.finixMerchantId,
      amount: totalCents,
      currency: "USD",
      source: instrumentId,
      fee_profile: feeStrategy.feeProfileId,
      ...(method !== "bank" && { fraud_session_id: fraudSessionId }),
      idempotency_id: idempotencyId,
      statement_descriptor: church.name.slice(0, 18).toUpperCase(),
      tags: {
        source: "wgc_admin_payment",
        merchantId: church.finixMerchantId,
        churchId: church.id,
        adminUserId: auth.userId,
        donation_amount_cents: String(donationAmountCents),
        processing_fee_cents: String(feeStrategy.expectedFeeCents),
        donor_covers_fee: String(coverFees),
        fee_strategy: feeStrategy.feePaidBy,
        card_brand: feeStrategy.normalizedCardBrand || "NONE",
        fee_percentage_bps: String(feeStrategy.percentageBasisPoints),
        fee_fixed_cents: String(feeStrategy.fixedFeeCents),
        fee_calculation_version: FEE_CALCULATION_VERSION,
        ...(fundName ? { fundName } : {}),
        [ATTEMPT_KEY_TAG]: idempotencyId,
      },
    };

    if (feeStrategy.transferSupplementalFeeCents > 0) {
      transferPayload.supplemental_fee = feeStrategy.transferSupplementalFeeCents;
    }

    const goodsServicesProvidedValue = Boolean(goodsServicesProvided);
    const goodsServicesFairMarketValueCentsValue = goodsServicesProvidedValue ? goodsServicesFairMarketValueCents ?? 0 : null;
    const recordedContributionAmountCents = goodsServicesProvidedValue
      ? computeRecordedContributionAmountCents(donationAmountCents, goodsServicesFairMarketValueCentsValue ?? 0)
      : donationAmountCents;

    // Everything the payment record needs, decided before the charge, so recovery records exactly the same thing.
    const giftSnapshot: GiftSnapshot = {
      finixMerchantId: church.finixMerchantId,
      instrumentId,
      identityId,
      source: "wgc_admin_payment",
      tags: transferPayload.tags,
      payment: {
        churchId: church.id,
        donorId: donorRecord.id,
        // Team-access Checkpoint 3: no "assign to another user" parameter
        // exists in this flow today (createdByAdminUserId below has always
        // been unconditionally the acting session user, never
        // client-selectable) — so this defaults to the acting merchant user
        // for every role, which also happens to satisfy "FUNDRAISER is
        // always forced to themselves" for free, without extra branching.
        // Building an explicit OWNER/ADMIN "assign to someone else" control
        // would be new UI + API surface, out of scope for this checkpoint.
        attributedUserId: auth.userId,
        finixBuyerIdentityId: identityId,
        finixPaymentInstrumentId: instrumentId,
        amountCents: totalCents,
        donationAmountCents,
        feeCoveredCents,
        paymentMethodType: method === "card" ? "PAYMENT_CARD" : "BANK_ACCOUNT",
        idempotencyId,
        fraudSessionId,
        fundName: fundName || null,
        studentId: resolvedStudent.studentId,
        studentTermLabel: resolvePaymentTerm({
          termFieldEnabled: church.termFieldEnabled,
          submittedTerm: submittedTermLabel,
          studentTerm: resolvedStudent.termLabel,
        }),
        studentGivenFor: resolvedStudent.givenFor,
        note: note || null,
        isAnonymous: isAnonymous ?? false,
        createdByAdminUserId: auth.userId,
        goodsServicesProvided: goodsServicesProvidedValue,
        goodsServicesDescription: goodsServicesProvidedValue ? goodsServicesDescription : null,
        goodsServicesFairMarketValueCents: goodsServicesFairMarketValueCentsValue,
        goodsServicesInternalNote: goodsServicesProvidedValue ? goodsServicesInternalNote : null,
        recordedContributionAmountCents,
        donorCoversFee: coverFees,
        cardBrand: feeStrategy.normalizedCardBrand,
        percentageBps: feeStrategy.percentageBasisPoints,
        fixedFeeCents: feeStrategy.fixedFeeCents,
        feeCalculationVersion: FEE_CALCULATION_VERSION,
        merchantExpectedNetCents: totalCents - feeStrategy.expectedFeeCents,
      },
      givingLinkId: null,
      claimedOneTimeLinkId: null,
      eventRegistrationId: null,
      sendReceipt: true,
      newDonor: null,
      campaignRef: null,
    };
    await saveChargeSnapshot(idempotencyId, "GIFT", church.id, giftSnapshot);

    let transfer;
    chargeRequested = true;
    try {
      transfer = await finixClient.createTransfer(transferPayload);
    } catch (err) {
      const refused = isDefinitiveRefusal(err);
      chargeRequested = !refused;
      await prisma.paymentAttempt.update({ where: { id: attempt.id }, data: { status: refused ? "FAILED" : "UNKNOWN" } });
      return chargeFailureResponse(err, "We couldn’t complete your donation. No charge was made.", { action: "createTransfer" });
    }

    const { payment: newPayment } = await recordGiftCharge(transfer, attempt.id, giftSnapshot);

    await logDashboardAction({
      churchId: church.id,
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.rawRole,
      action: "TAKE_PAYMENT",
      entityType: "PAYMENT",
      entityId: newPayment.id,
      metadata: {
        donorId: donorRecord.id,
        amountCents: totalCents,
        feeCents: feeCoveredCents,
        fundName,
      },
    });

    if ((transfer.state || "").toUpperCase() === "FAILED") {
      await sendPaymentFailedEmail(newPayment.id, church.id, { failureCode: transfer.failure_code });
    }

    const succeeded = (transfer.state || "").toUpperCase() === "SUCCEEDED";
    if (succeeded) {
      try {
        await sendDonationReceipt(newPayment.id, church.id);
      } catch (err) {
        console.error("Failed to send donation receipt:", err);
      }
      try {
        // Notifies whoever this payment is attributed to — auth.userId
        // (the staff member running Take Payment) was already snapshotted
        // onto newPayment.attributedUserId above, which
        // notifyMerchantOfNewDonation reads directly.
        await notifyMerchantOfNewDonation(newPayment.id, church.id);
      } catch (err) {
        console.error("Failed to notify merchant of new donation:", err);
      }
      // Planning Center: send the gift now (after the response; never affects this payment).
      triggerPlanningCenterSync(newPayment.id);
    }

    return NextResponse.json({ success: true, transferId: transfer.id, state: transfer.state });
  } catch (error: any) {
    console.error("Admin take-payment failed:", error);
    if (openAttemptId) {
      try {
        await prisma.paymentAttempt.updateMany({ where: { id: openAttemptId, status: "PROCESSING" }, data: { status: chargeRequested ? "UNKNOWN" : "FAILED" } });
      } catch (markErr) {
        console.error("Failed to update payment attempt:", markErr);
      }
    }
    if (chargeRequested) {
      return confirmingPaymentResponse(error, { route: `/api/merchant/transactions/payments/take-payment`, action: "TAKE_PAYMENT_AFTER_CHARGE" });
    }
    return toSafeErrorResponse(error, 402, {
      route: `/api/merchant/transactions/payments/take-payment`,
      action: "TAKE_PAYMENT",
    });
  }
}
