import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { finixClient } from "@/lib/finix/client";
import { linkBankInstrumentToMerchant } from "@/lib/finix/linkInstrumentToMerchant";
import { needsBankVerification, BANK_VERIFICATION_REQUIRED_MESSAGE } from "@/lib/finix/bankVerification";
import { parseFinixDate } from "@/lib/finix/parseFinixDate";
import { syncPaymentInstrument } from "@/lib/finix/sync/syncPaymentInstruments";
import { hashSetupLinkToken } from "@/lib/subscriptions/setupLinkToken";
import { checkSetupLinkRateLimit } from "@/lib/subscriptions/setupLinkRateLimit";
import { isValidEmail, normalizePhone } from "@/lib/donors/donorContact";
import { sendWgcAdminEmail } from "@/lib/email";
import { isDefinitiveRefusal } from "@/lib/payments/chargeFailure";
import { saveChargeSnapshot } from "@/lib/payments/chargeSnapshot";
import { recordSetupLinkSubscription, recoverHeldSetupLink, setupSnapshotKey, type SetupLinkSnapshot } from "@/lib/subscriptions/completeSetupLink";

/**
 * Public, unauthenticated completion of a donor-initiated recurring setup.
 * Mirrors the exact tokenization pattern already used by /api/g/[slug]/donate:
 * the browser only ever sends an opaque Finix.js token (or wallet token),
 * never raw card/bank data. Terms (amount/frequency/dates) always come from
 * the server-stored SubscriptionSetupLink row — never from the request body
 * — so a tampered client request cannot alter what the donor is charged.
 */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ip = req.headers.get("x-forwarded-for") || "unknown";
  if (!checkSetupLinkRateLimit(`complete:${ip}`)) {
    return NextResponse.json({ error: "Too many requests. Please try again shortly." }, { status: 429 });
  }

  const body = await req.json();
  const { finixToken, donorFirstName, donorLastName, donorPhone, consentAccepted } = body;

  if (!finixToken) return NextResponse.json({ error: "Missing payment token" }, { status: 400 });
  if (consentAccepted !== true) return NextResponse.json({ error: "You must accept the recurring donation terms to continue" }, { status: 400 });

  const tokenHash = hashSetupLinkToken(token);

  // Atomic single-use claim: only the request that flips SENT/PENDING ->
  // COMPLETING wins; a concurrent double-submit (double-click, network
  // retry) sees count === 0 and is rejected rather than creating two
  // subscriptions from one link.
  const claim = await prisma.subscriptionSetupLink.updateMany({
    where: { tokenHash, status: { in: ["PENDING", "SENT"] }, expiresAt: { gt: new Date() } },
    data: { status: "COMPLETING" },
  });
  if (claim.count === 0) {
    const existing = await prisma.subscriptionSetupLink.findUnique({ where: { tokenHash } });
    if (existing?.status === "COMPLETING") {
      // An earlier try never finished: check Finix before telling the donor anything.
      const result = await recoverHeldSetupLink({ tokenHash }).catch((err) => {
        console.error("Failed to recover a held setup link:", err);
        return "unreachable" as const;
      });
      if (result !== "recorded") {
        return NextResponse.json({ error: "We’re confirming your recurring donation. Please do not submit it again." }, { status: 503 });
      }
      // The earlier try did work: tell the donor so, rather than "already used".
      const done = await prisma.subscriptionSetupLink.findUnique({ where: { tokenHash } });
      if (done) {
        return NextResponse.json({
          success: true,
          donorName: `${done.donorFirstName ?? ""} ${done.donorLastName ?? ""}`.trim(),
          amountCents: done.amountCents,
          billingInterval: done.billingInterval,
          nextBillingDate: null,
          paymentMethodLastFour: null,
        });
      }
    }
    if (existing?.status === "COMPLETED") return NextResponse.json({ error: "This setup link has already been used." }, { status: 410 });
    if (existing?.status === "REVOKED") return NextResponse.json({ error: "This setup link has been revoked." }, { status: 410 });
    return NextResponse.json({ error: "This setup link is invalid or has expired." }, { status: 410 });
  }

  const link = await prisma.subscriptionSetupLink.findUnique({ where: { tokenHash } });
  if (!link) return NextResponse.json({ error: "This setup link is invalid." }, { status: 404 });

  // Set once Finix has, or may have, created the subscription: from then on this link must never create another.
  let mayExist = false;

  try {
    const church = await prisma.church.findUnique({ where: { id: link.churchId } });
    if (!church?.finixMerchantId) throw new Error("Organization is not fully onboarded");

    const firstName = (donorFirstName || link.donorFirstName || "").trim();
    const lastName = (donorLastName || link.donorLastName || "").trim();
    const email = link.donorEmail;
    if (!isValidEmail(email)) throw new Error("Invalid donor email on file");
    const normalizedPhone = donorPhone ? normalizePhone(donorPhone) : null;

    const identity = await finixClient.createBuyerIdentity({
      entity: { first_name: firstName || "Donor", last_name: lastName || "Donor", email, phone: normalizedPhone || undefined },
    });
    const identityId = identity?.id;
    if (!identityId) throw new Error("Failed to create buyer identity");

    const instrument = await finixClient.createPaymentInstrument({ identity: identityId, token: finixToken, type: "TOKEN" });
    const instrumentId = instrument?.id;
    if (!instrumentId) throw new Error("Failed to create payment instrument");
    await linkBankInstrumentToMerchant({ instrument, merchantId: church.finixMerchantId, source: "recurring-setup" });
    if (needsBankVerification(instrument)) throw new Error(BANK_VERIFICATION_REQUIRED_MESSAGE);

    const donorRecord = await prisma.donor.upsert({
      where: { finixIdentityId: identityId },
      create: { churchId: link.churchId, finixIdentityId: identityId, name: `${firstName} ${lastName}`.trim() || null, email, phone: normalizedPhone },
      update: { name: `${firstName} ${lastName}`.trim() || undefined, phone: normalizedPhone ?? undefined },
    });

    try {
      await syncPaymentInstrument(instrumentId, { churchId: link.churchId, donorId: donorRecord.id });
    } catch (err) {
      console.error("Failed to snapshot payment instrument for setup-link completion:", err);
    }

    // Saved before Finix is asked, so recovery can finish the setup if the answer or a later write is lost.
    const snapshot: SetupLinkSnapshot = {
      finixMerchantId: church.finixMerchantId,
      organizationName: church.name,
      organizationEmail: church.primaryContactEmail ?? null,
      donorId: donorRecord.id,
      identityId,
      instrumentId,
      firstName,
      lastName,
      email,
      ip: ip !== "unknown" ? ip : null,
      userAgent: req.headers.get("user-agent") || null,
    };
    await saveChargeSnapshot(setupSnapshotKey(link.id), "SETUP_LINK", link.churchId, snapshot);

    mayExist = true;
    const finixSubscription = await finixClient.createSubscription({
      amount: link.amountCents,
      currency: "USD",
      billing_interval: link.billingInterval as any,
      linked_to: church.finixMerchantId,
      linked_type: "MERCHANT",
      buyer_details: { identity_id: identityId, instrument_id: instrumentId },
      tags: { source: "wgc_setup_link", churchId: link.churchId, setupLinkId: link.id },
    });
    if (!finixSubscription?.id) throw new Error("Failed to create subscription");

    const { paymentMethodLastFour, donorName } = await recordSetupLinkSubscription(link, snapshot, finixSubscription);

    return NextResponse.json({
      success: true,
      donorName,
      amountCents: link.amountCents,
      billingInterval: link.billingInterval,
      nextBillingDate: parseFinixDate(finixSubscription.next_billing_date),
      paymentMethodLastFour,
    });
  } catch (err: any) {
    // Release the claim so the donor can retry with the same link rather
    // than being permanently locked out by a transient Finix API failure.
    if (mayExist && !isDefinitiveRefusal(err)) {
      // The link stays held: opening it again must not create a second recurring gift.
      console.error(`Recurring setup unconfirmed for setup link ${link.id}:`, err);
      await prisma.subscriptionSetupLink.update({ where: { id: link.id }, data: { failureReason: `Unconfirmed: ${err.message || "no answer"}`.slice(0, 500) } }).catch(() => null);
      await sendWgcAdminEmail({
        merchantName: link.churchId,
        contactEmail: link.donorEmail,
        newStatus: "ORPHANED_CHARGE",
        whatHappened: `A recurring setup link (${link.id}) may have created a Finix subscription that WGC did not finish recording.`,
        actionNeeded: "WGC will try to finish it automatically. If a second message follows, check Finix for a subscription tagged with this setup link.",
        adminDashboardLink: `${process.env.NEXT_PUBLIC_APP_URL || "https://www.wgcpayments.com"}/admin/merchants`,
        customSubject: "[Action Needed] Unconfirmed recurring gift setup",
      }).catch((mailErr: unknown) => console.error("Failed to alert about unconfirmed setup:", mailErr));
      return NextResponse.json({ error: "We’re confirming your recurring donation. Please do not submit it again." }, { status: 503 });
    }
    await prisma.subscriptionSetupLink.update({
      where: { id: link.id },
      data: { status: "SENT", failureReason: err.message || "Setup failed" },
    });
    if (err.message === BANK_VERIFICATION_REQUIRED_MESSAGE) return NextResponse.json({ error: err.message }, { status: 400 });
    return NextResponse.json({ error: "We couldn't set up your recurring donation. Please check your payment details and try again." }, { status: 502 });
  }
}
