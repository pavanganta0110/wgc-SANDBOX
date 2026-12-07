import { getEventFee } from "@/lib/eventRegistration/eventFees";
import { describeSendFailure } from "@/lib/emailLimits";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { loadPdfImage } from "@/lib/pdf/pdfImage";
import { renderToBuffer } from "@react-pdf/renderer";
import { sendWgcEmail } from "@/lib/email";
import { donorPortalLinkParagraph } from "@/lib/donorPortal/portalLink";
import { formatCents } from "@/lib/format";
import { formatPersonName } from "@/lib/formatPersonName";
import { publicOrgName, legalDocOrgName } from "@/lib/settings/orgDisplayName";
import { parseReceiptSettings } from "@/lib/givingLinks/types";
import { resolveReceiptSettings } from "@/lib/settings/receiptDefaults";
import { resolveAcknowledgmentText } from "@/lib/settings/acknowledgmentDefaults";
import { generateReceiptNumber } from "@/lib/giving/receiptNumber";
import { canIssueReceipt, NO_RECEIPT_MESSAGE } from "@/lib/giving/receiptEligibility";
import { computeRecordedContributionAmountCents } from "@/lib/giving/goodsServices";
import { describeInstrumentType } from "@/lib/givingLinks/attempts";
import { logDashboardAction } from "@/lib/dashboardAudit";
import { notifyEvent } from "@/lib/settings/notificationDispatch";
import { noteOnCustomerReceipt, noteOnStaffCopy, PAYMENT_MODE_RECEIPT_TEXT } from "@/lib/settings/paymentMode";
import { escapeHtml } from "@/lib/eventRegistration/emailTemplates";
import { DonationReceiptPdf, type DonationReceiptPdfProps } from "@/lib/giving/pdf/DonationReceiptPdf";

/**
 * The single, settings-driven path for a completed donation's receipt —
 * both the email body and the attached PDF are built from the organization's
 * saved Settings -> Receipts configuration (falling back to neutral
 * defaults when unset), the same settings an admin sees in the in-app
 * preview. Never assumes the organization is a church; every string here
 * reads from Church.name / organization settings, not a hardcoded label.
 *
 * Every call creates a new, immutable DonationReceipt version — the first
 * call for a payment creates version 1; any later call (a correction to
 * goods/services info, or an explicit resend) supersedes the prior
 * non-superseded version and creates the next one. Nothing about a
 * previously issued receipt is ever mutated in place, so a donor who
 * already received version 1 can be shown exactly what changed.
 */
/**
 * The processing fee a donor covered, to show on a receipt: only when the church turned the setting on AND the
 * donor actually covered one. Otherwise 0, so nothing is shown. (The setting existed before but was never passed
 * to the receipt, so turning it on had no effect on real receipts.)
 */
export function coveredFeeForReceipt(showSetting: boolean, feeCoveredCents: number | null | undefined): number {
  return showSetting && typeof feeCoveredCents === "number" && feeCoveredCents > 0 ? feeCoveredCents : 0;
}

const EVENT_PAYMENT_WORDS = { FULL: "registration payment", DEPOSIT: "registration deposit", BALANCE: "balance payment" } as const;

function eventFeeAcknowledgment(eventName: string): string {
  return `This is a registration payment for ${eventName}. It is not a charitable gift, and no part of it is recorded as a contribution.`;
}

type ReceiptFinancialSnapshot = {
  receiptNumber: string;
  paymentAmountCents: number;
  goodsServicesProvided: boolean;
  goodsServicesDescription: string | null;
  goodsServicesFairMarketValueCents: number | null;
  recordedContributionAmountCents: number;
  acknowledgmentText: string;
};

/**
 * Everything needed to render a DonationReceiptPdf except the
 * receipt-specific financial/legal fields (amount, goods/services,
 * acknowledgment text, receipt number) — those are supplied separately so
 * a historical DonationReceipt version can be re-rendered later using its
 * own stored snapshot instead of the payment's current (possibly since
 * corrected) values. Organization/donor display details are always
 * current-state (name spelling, org branding) rather than snapshotted —
 * only the financial/legal content that must never silently drift is
 * pinned per version.
 */
export async function buildDonationReceiptPdfProps(
  payment: NonNullable<Awaited<ReturnType<typeof prisma.payment.findFirst>>>,
  churchId: string,
  snapshot: ReceiptFinancialSnapshot
): Promise<{ props: DonationReceiptPdfProps; donorEmail: string | null; donorName: string; church: NonNullable<Awaited<ReturnType<typeof prisma.church.findUnique>>> }> {
  const [church, donor, instrument] = await Promise.all([
    prisma.church.findUnique({ where: { id: churchId } }),
    payment.donorId ? prisma.donor.findUnique({ where: { id: payment.donorId } }) : null,
    payment.finixPaymentInstrumentId
      ? prisma.finixPaymentInstrumentSnapshot.findUnique({ where: { finixPaymentInstrumentId: payment.finixPaymentInstrumentId } })
      : null,
  ]);
  if (!church) throw new Error("Organization not found");

  const settings = resolveReceiptSettings(church);
  const orgName = legalDocOrgName(church);

  // anonymousPreference / Payment.isAnonymous mean "don't show my name
  // publicly" (donor walls, staff-facing top-donor lists) — they must
  // never apply here. A receipt is a private tax document sent only to
  // the donor themselves; blanking their own name on their own copy
  // doesn't protect anyone's privacy, it just looks like a broken receipt
  // (2026-09-07 report: a real donor's receipt showed "Anonymous Donor"
  // instead of their name). Always show the real donor identity on the
  // document itself.
  const donorName = formatPersonName(donor?.name || "Donor");

  const last4 = instrument?.cardLast4 || instrument?.bankLast4 || null;
  const paymentMethodLabel = `${describeInstrumentType(payment.paymentMethodType)}${last4 ? ` •••• ${last4}` : ""}`;

  const donorAddress = donor?.addressLine1
    ? [donor.addressLine1, donor.addressLine2, [donor.city, donor.state, donor.postalCode].filter(Boolean).join(", ")].filter(Boolean).join(", ")
    : null;

  const organizationAddress = church.addressLine1
    ? [church.addressLine1, church.addressLine2, [church.city, church.state, church.postalCode].filter(Boolean).join(", ")].filter(Boolean).join(", ")
    : null;

  const eventFee = await getEventFee(payment);
  const props: DonationReceiptPdfProps = {
    organizationName: orgName,
    organizationLogo: await loadPdfImage(church.logoUrl),
    organizationAddress: settings.showAddress ? organizationAddress : null,
    organizationEmail: settings.showEmail ? church.supportEmail || church.primaryContactEmail || null : null,
    organizationPhone: settings.showPhone ? church.phone || null : null,
    organizationWebsite: settings.showWebsite ? church.website || null : null,
    organizationTaxId: settings.showTaxId ? church.taxId || null : null,
    donorName,
    donorEmail: donor?.email || null,
    donorAddress,
    receiptNumber: snapshot.receiptNumber,
    transactionReference: settings.showDonationReference ? payment.finixTransferId || payment.id : payment.id,
    donationDate: payment.createdAt,
    amountCents: snapshot.paymentAmountCents,
    donorCoveredFeeCents: coveredFeeForReceipt(settings.showDonorCoveredFee, payment.feeCoveredCents),
    fundName: settings.showFund ? payment.fundName : null,
    paymentMode: Boolean(church.paymentMode) || Boolean(eventFee),
    paymentNote: noteOnCustomerReceipt(church.receiptNoteMode) ? payment.note?.trim() || null : null,
    paymentMethodLabel: settings.showPaymentMethodLastFour ? paymentMethodLabel : describeInstrumentType(payment.paymentMethodType),
    isRecurring: false,
    recurringInterval: null,
    // A registration fee is not a gift with something given back, so it has no contribution breakdown.
    goodsServicesProvided: eventFee ? false : snapshot.goodsServicesProvided,
    goodsServicesFairMarketValueCents: snapshot.goodsServicesFairMarketValueCents,
    recordedContributionAmountCents: snapshot.recordedContributionAmountCents,
    acknowledgmentText: snapshot.acknowledgmentText,
    disclaimer: eventFee ? PAYMENT_MODE_RECEIPT_TEXT.disclaimer : settings.disclaimer,
    // The organization's receipt footer is written for gifts.
    footer: eventFee ? "" : settings.footer,
  };

  return { props, donorEmail: donor?.email || null, donorName, church };
}

/**
 * Renders a payment's receipt PDF without sending or issuing anything — used by the donor portal. Uses the latest
 * non-superseded issued version's pinned financial snapshot when one exists (exactly what the donor was sent);
 * otherwise builds the same snapshot sendDonationReceipt would, with the same deterministic receipt number, and
 * persists nothing.
 */
export async function renderDonationReceiptPdfForPayment(paymentId: string, churchId: string): Promise<{ pdf: Buffer; fileName: string }> {
  const payment = await prisma.payment.findFirst({ where: { id: paymentId, churchId } });
  if (!payment) throw new Error("Payment not found");
  if (!canIssueReceipt(payment.status)) throw new Error(NO_RECEIPT_MESSAGE);
  const church = await prisma.church.findUnique({ where: { id: churchId } });
  if (!church) throw new Error("Organization not found");

  const issued = await prisma.donationReceipt.findFirst({ where: { paymentId, churchId, supersededAt: null }, orderBy: { version: "desc" } });

  const eventFee = await getEventFee(payment);
  let snapshot: ReceiptFinancialSnapshot;
  let fileName: string;
  if (issued) {
    snapshot = {
      receiptNumber: issued.receiptNumber,
      paymentAmountCents: issued.paymentAmountCentsSnapshot,
      goodsServicesProvided: issued.goodsServicesProvidedSnapshot,
      goodsServicesDescription: issued.goodsServicesDescriptionSnapshot,
      goodsServicesFairMarketValueCents: issued.goodsServicesFairMarketValueCentsSnapshot,
      recordedContributionAmountCents: issued.recordedContributionAmountCentsSnapshot ?? issued.paymentAmountCentsSnapshot,
      acknowledgmentText: issued.acknowledgmentTextSnapshot,
    };
    fileName = `receipt-${issued.receiptNumber}${issued.version > 1 ? `-v${issued.version}` : ""}.pdf`;
  } else {
    const receiptNumber = payment.receiptNumber || generateReceiptNumber(church.receiptNumberPrefix, payment.id, payment.createdAt);
    const paymentAmountCents = payment.donationAmountCents ?? payment.amountCents;
    const goodsServicesProvided = payment.goodsServicesProvided;
    const goodsServicesDescription = goodsServicesProvided ? payment.goodsServicesDescription : null;
    const goodsServicesFairMarketValueCents = goodsServicesProvided ? payment.goodsServicesFairMarketValueCents ?? 0 : null;
    snapshot = {
      receiptNumber,
      paymentAmountCents,
      goodsServicesProvided,
      goodsServicesDescription,
      goodsServicesFairMarketValueCents,
      recordedContributionAmountCents:
        payment.recordedContributionAmountCents ??
        (goodsServicesProvided ? computeRecordedContributionAmountCents(paymentAmountCents, goodsServicesFairMarketValueCents ?? 0) : paymentAmountCents),
      acknowledgmentText: eventFee ? eventFeeAcknowledgment(eventFee.eventName) : resolveAcknowledgmentText(church, goodsServicesDescription, goodsServicesFairMarketValueCents),
    };
    fileName = `receipt-${receiptNumber}.pdf`;
  }

  const { props } = await buildDonationReceiptPdfProps(payment, churchId, snapshot);
  const pdf = (await renderToBuffer(DonationReceiptPdf(props))) as unknown as Buffer;
  return { pdf, fileName };
}

export async function sendDonationReceipt(
  paymentId: string,
  churchId: string,
  actorUserId: string | null = null,
  additionalRecipients: string[] = []
) {
  const payment = await prisma.payment.findFirst({ where: { id: paymentId, churchId } });
  if (!payment) throw new Error("Payment not found");
  // A receipt confirms money that arrived. Never send one for a payment that is still pending or that failed,
  // whichever route asked (checkout, webhook, reconciliation, or a staff resend).
  if (String(payment.status || "").toUpperCase() !== "SUCCEEDED") {
    throw new Error("A receipt can only be sent for a payment that succeeded.");
  }

  const church = await prisma.church.findUnique({ where: { id: churchId } });
  if (!church) throw new Error("Organization not found");

  const receiptNumber = payment.receiptNumber || generateReceiptNumber(church.receiptNumberPrefix, payment.id, payment.createdAt);

  const paymentAmountCents = payment.donationAmountCents ?? payment.amountCents;
  const goodsServicesProvided = payment.goodsServicesProvided;
  const goodsServicesDescription = goodsServicesProvided ? payment.goodsServicesDescription : null;
  const goodsServicesFairMarketValueCents = goodsServicesProvided ? payment.goodsServicesFairMarketValueCents ?? 0 : null;
  const recordedContributionAmountCents =
    payment.recordedContributionAmountCents ??
    (goodsServicesProvided ? computeRecordedContributionAmountCents(paymentAmountCents, goodsServicesFairMarketValueCents ?? 0) : paymentAmountCents);
  const eventFee = await getEventFee({ ...payment, recordedContributionAmountCents });
  const neutral = Boolean(church.paymentMode) || Boolean(eventFee);
  const acknowledgmentText = eventFee ? eventFeeAcknowledgment(eventFee.eventName) : resolveAcknowledgmentText(church, goodsServicesDescription, goodsServicesFairMarketValueCents);

  const { props: pdfProps, donorEmail, donorName } = await buildDonationReceiptPdfProps(payment, churchId, {
    receiptNumber,
    paymentAmountCents,
    goodsServicesProvided,
    goodsServicesDescription,
    goodsServicesFairMarketValueCents,
    recordedContributionAmountCents,
    acknowledgmentText,
  });

  // The payer's own email is the normal recipient. When it's missing (a phone payment taken without one), staff can
  // still send the receipt by typing an address — that address then becomes the recipient instead of a cc.
  const extraRecipients = additionalRecipients.map((e) => e.trim()).filter(Boolean);
  if (!donorEmail && extraRecipients.length === 0) {
    throw new Error(church.paymentMode ? PAYMENT_MODE_RECEIPT_TEXT.missingEmailError : "Donor is missing an email address — receipt not sent");
  }
  const toEmail = donorEmail ?? extraRecipients[0];
  const ccEmails = donorEmail ? extraRecipients : extraRecipients.slice(1);

  const settings = resolveReceiptSettings(church);
  // Donors see the Public Display Name; the attached PDF (a tax document) keeps the legal name.
  const orgName = publicOrgName(church);

  // Settings made on the giving link itself (Giving Link -> Receipt) take priority over
  // the organization-wide receipt settings for gifts made through that link.
  const link = payment.givingLinkId
    ? await prisma.givingLink.findFirst({ where: { id: payment.givingLinkId, churchId }, select: { receiptSettingsJson: true } })
    : null;
  const linkSettings = parseReceiptSettings(link?.receiptSettingsJson);
  const linkCustomMessage = (linkSettings.customMessage || "").trim();
  const linkSenderName = (linkSettings.senderName || "").trim();
  const linkReplyTo = (linkSettings.replyTo || "").trim();
  const replyTo = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(linkReplyTo) ? linkReplyTo : settings.replyToEmail;

  const pdf = await renderToBuffer(DonationReceiptPdf(pdfProps));

  const subject = eventFee
    ? `Payment receipt for ${eventFee.eventName}`
    : ((linkSettings.subject || "").trim() || settings.subjectTemplate).replace(/\[Organization Name\]/gi, orgName);

  const lines: string[] = [];
  lines.push(`<p>Hi ${donorName},</p>`);
  if (settings.header && !eventFee) lines.push(`<p>${settings.header}</p>`);
  lines.push(
    eventFee
      ? `<p>We received your ${EVENT_PAYMENT_WORDS[eventFee.installment]} of <strong>${formatCents(paymentAmountCents)}</strong> to <strong>${orgName}</strong> for <strong>${escapeHtml(eventFee.eventName)}</strong>.</p>`
      : church.paymentMode
      ? `<p>${PAYMENT_MODE_RECEIPT_TEXT.emailLine(formatCents(paymentAmountCents), orgName)}</p>`
      : `<p>Thank you for your gift of <strong>${formatCents(paymentAmountCents)}</strong> to <strong>${orgName}</strong>.</p>`
  );
  if (settings.showFund && payment.fundName) lines.push(`<p>Fund/Campaign: ${payment.fundName}</p>`);
  if (pdfProps.paymentNote) lines.push(`<p>Note: ${escapeHtml(pdfProps.paymentNote)}</p>`);
  const coveredFeeCents = coveredFeeForReceipt(settings.showDonorCoveredFee, payment.feeCoveredCents);
  if (coveredFeeCents > 0) {
    lines.push(`<p>You ${neutral ? "covered" : "generously covered"} ${formatCents(coveredFeeCents)} in processing and platform fees.</p>`);
  }
  if (settings.showDonationReference) lines.push(`<p>Receipt Number: ${receiptNumber}</p>`);
  if (!eventFee) lines.push(`<p>${linkCustomMessage ? escapeHtml(linkCustomMessage).replace(/\n/g, "<br/>") : settings.thankYouMessage}</p>`);
  if (eventFee || linkSettings.includeTaxLanguage !== false) lines.push(`<p>${escapeHtml(acknowledgmentText)}</p>`);
  if (goodsServicesProvided && !eventFee) {
    lines.push(`<p>Payment Amount: ${formatCents(paymentAmountCents)}<br/>Fair Market Value: ${formatCents(goodsServicesFairMarketValueCents ?? 0)}<br/>${church.paymentMode ? "Recorded Amount" : "Recorded Contribution Amount"}: ${formatCents(recordedContributionAmountCents)}</p>`);
  }
  lines.push(donorPortalLinkParagraph(church.slug, neutral));
  if (settings.footer && !eventFee) lines.push(`<p style="font-size:12px;color:#64748b;">${settings.footer}</p>`);
  if (!eventFee && linkSettings.includeTaxLanguage !== false) lines.push(`<p style="font-size:11px;color:#94a3b8;">${settings.disclaimer}</p>`);

  // Version this receipt: supersede whatever was the current (non-superseded)
  // version for this payment before creating the new one.
  const latest = await prisma.donationReceipt.findFirst({ where: { paymentId }, orderBy: { version: "desc" } });
  const nextVersion = latest ? latest.version + 1 : 1;
  if (latest && !latest.supersededAt) {
    await prisma.donationReceipt.update({ where: { id: latest.id }, data: { supersededAt: new Date() } });
  }

  const result = await sendWgcEmail({
    to: toEmail,
    cc: ccEmails,
    subject,
    title: neutral ? PAYMENT_MODE_RECEIPT_TEXT.emailTitle : "Thank You for Your Gift",
    badgeText: "Receipt",
    badgeColor: "#10B981",
    // Church-branded (Settings -> Branding / Receipts), matching the attached PDF.
    logoUrl: church.logoUrl || undefined,
    logoAlt: orgName,
    senderName: linkSenderName || settings.senderName || orgName,
    ...(replyTo ? { replyTo } : {}),
    bodyHtml: lines.join("\n"),
    attachments: [{ filename: `receipt-${receiptNumber}${nextVersion > 1 ? `-v${nextVersion}` : ""}.pdf`, content: pdf as unknown as Buffer }],
    log: {
      churchId,
      donorId: payment.donorId ?? null,
      recipientName: donorName,
      category: "DONATION_RECEIPT",
      relatedEntityType: "Payment",
      relatedEntityId: paymentId,
      createdByUserId: actorUserId,
      isResend: nextVersion > 1,
    },
  });

  try {
    await prisma.donationReceipt.create({
      data: {
        paymentId,
        churchId,
        version: nextVersion,
        receiptNumber,
        paymentAmountCentsSnapshot: paymentAmountCents,
        goodsServicesProvidedSnapshot: goodsServicesProvided,
        goodsServicesDescriptionSnapshot: goodsServicesDescription,
        goodsServicesFairMarketValueCentsSnapshot: goodsServicesFairMarketValueCents,
        recordedContributionAmountCentsSnapshot: recordedContributionAmountCents,
        acknowledgmentTextSnapshot: acknowledgmentText,
        recipientEmail: toEmail,
        sentAt: result.success ? new Date() : null,
        failureReason: result.success ? null : describeSendFailure(result.error),
        createdByUserId: actorUserId,
      },
    });
  } catch (err) {
    // Another send for this payment recorded the same version first
    // (DonationReceipt(paymentId, version) is unique). Keep theirs.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      console.info(`Receipt v${nextVersion} for payment ${paymentId} was already recorded by a concurrent send`);
    } else {
      throw err;
    }
  }

  await prisma.payment.update({
    where: { id: payment.id },
    data: {
      receiptNumber,
      receiptStatus: result.success ? "SENT" : "FAILED",
      receiptSentAt: result.success ? new Date() : payment.receiptSentAt,
      recordedContributionAmountCents,
    },
  });

  await logDashboardAction({
    churchId,
    actorUserId,
    action: nextVersion > 1 ? "giving.donation_receipt_corrected_and_resent" : "giving.donation_receipt_sent",
    entityType: "payment",
    entityId: paymentId,
    metadata: { receiptNumber, version: nextVersion, success: result.success, goodsServicesProvided },
  });

  if (!result.success) throw new Error("Failed to send donation receipt");
  return { receiptNumber, recipientEmail: toEmail, version: nextVersion };
}

/**
 * Sent to the church/seller when a donation completes — the merchant-facing
 * counterpart to sendDonationReceipt (which goes to the donor). Routes
 * through notifyEvent so it respects the org's own NotificationPreference
 * for DONATION_RECEIVED (opt-in by default — see that event's own comment
 * in notificationEvents.ts for why) and the same recipient priority
 * (supportEmail -> financeEmail -> primaryContactEmail) as every other
 * seller-facing notification.
 *
 * Call this from the same place(s) sendDonationReceipt is called for a
 * genuinely new success — the synchronous /api/g/[slug]/donate success path
 * and the async Finix webhook's PENDING->SUCCEEDED transition — never from
 * a resend or reconciliation backfill, so an org is only ever notified once
 * per real donation.
 */
export async function notifyMerchantOfNewDonation(paymentId: string, churchId: string) {
  const payment = await prisma.payment.findFirst({ where: { id: paymentId, churchId } });
  if (!payment) return;

  const donor = payment.donorId ? await prisma.donor.findUnique({ where: { id: payment.donorId } }) : null;
  // Matches the anonymous-donor convention already used for staff-facing
  // surfaces (donor walls, top-donor lists) — see buildDonationReceiptPdfProps's
  // own comment above for why the donor's *own* receipt is the one place
  // this never applies.
  const donorName = payment.isAnonymous ? "An anonymous donor" : formatPersonName(donor?.name || "A donor");
  const amountCents = payment.donationAmountCents ?? payment.amountCents;
  const church = await prisma.church.findUnique({ where: { id: churchId }, select: { receiptNoteMode: true } });
  const staffNote = noteOnStaffCopy(church?.receiptNoteMode) ? payment.note?.trim() || null : null;

  const eventFee = await getEventFee(payment);
  const registrationNotice = eventFee
    ? {
        subject: `New registration payment: ${formatCents(amountCents)}`,
        title: "New registration payment",
        badgeText: "Registration",
        bodyHtml: `
      <p>${escapeHtml(donorName)} paid a ${EVENT_PAYMENT_WORDS[eventFee.installment]} of <strong>${formatCents(amountCents)}</strong> for <strong>${escapeHtml(eventFee.eventName)}</strong>.</p>
      ${staffNote ? `<p><strong>Note:</strong> ${escapeHtml(staffNote)}</p>` : ""}
    `,
      }
    : null;

  await notifyEvent({
    churchId,
    eventKey: "DONATION_RECEIVED",
    // Payment.attributedUserId is already the single source of truth for
    // "who this donation's activity belongs to" — the giving link's own
    // ownerUserId (self-service, on either the hosted /g/[slug] page or
    // the embedded widget — both create the Payment through the same
    // donate route), the staff member who ran Take Payment, or a
    // recurring charge's inherited subscription attribution (see
    // resolvePaymentAttributionFromGivingLink / resolveRecurringPaymentAttribution
    // in attributionSnapshot.ts). Reusing it here — rather than each
    // caller re-deriving or passing its own actor — means this
    // notification is correctly attributed on every donation path
    // automatically, with nothing new to wire up when a new one is added.
    recipientUserId: payment.attributedUserId,
    relatedEntityType: "Payment",
    relatedEntityId: paymentId,
    badgeColor: "#16A34A",
    ...(registrationNotice ?? {
      subject: `New donation received: ${formatCents(amountCents)}`,
      title: "New donation received",
      badgeText: "New Donation",
      bodyHtml: `
        <p>${donorName} gave <strong>${formatCents(amountCents)}</strong>${payment.fundName ? ` to <strong>${payment.fundName}</strong>` : ""}.</p>
        <table style="width:100%;text-align:left;border-collapse:collapse;margin-top:16px;font-size:14px;">
          <tr><td style="padding:8px 0;border-bottom:1px solid #E2E8F0;"><strong>Amount:</strong></td><td style="padding:8px 0;border-bottom:1px solid #E2E8F0;">${formatCents(amountCents)}</td></tr>
          <tr><td style="padding:8px 0;border-bottom:1px solid #E2E8F0;"><strong>Donor:</strong></td><td style="padding:8px 0;border-bottom:1px solid #E2E8F0;">${donorName}</td></tr>
          ${payment.fundName ? `<tr><td style="padding:8px 0;"><strong>Fund:</strong></td><td style="padding:8px 0;">${payment.fundName}</td></tr>` : ""}
          ${staffNote ? `<tr><td style="padding:8px 0;"><strong>Note:</strong></td><td style="padding:8px 0;">${escapeHtml(staffNote)}</td></tr>` : ""}
        </table>
      `,
    }),
  });

  await logDashboardAction({ churchId, action: "donation.merchant_notified", entityType: "payment", entityId: paymentId });
}
