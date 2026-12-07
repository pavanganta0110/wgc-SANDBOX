import { prisma } from "@/lib/prisma";
import { sendWgcEmail } from "@/lib/email";
import { formatCents } from "@/lib/format";
import { formatPersonName } from "@/lib/formatPersonName";
import { escapeHtml } from "@/lib/eventRegistration/emailTemplates";
import { describeInstrumentType } from "@/lib/givingLinks/attempts";

const GENERIC_REASON = "The payment was declined. Please contact your bank or try a different payment method.";

// Plain-language reasons only. Anything not listed (including fraud, lost or stolen card codes) gets the generic line.
const REASONS: Record<string, string> = {
  INSUFFICIENT_FUNDS: "There were not enough funds available. Please try a different payment method.",
  EXPIRED_CARD: "The card has expired. Please try a different card.",
  INVALID_ACCOUNT_NUMBER: "The card or account number was not accepted. Please check it, or try a different payment method.",
};

interface FailureOptions {
  failureCode?: string | null;
  /** Set for a merchant-triggered resend from Email Logs: sends again even though one already went out. */
  actorUserId?: string | null;
  additionalRecipients?: string[];
}

/**
 * Tells the payer a one-time payment did not go through, with a link back to the same giving page. Sent once per
 * payment: the donate route, the Finix webhook and reconciliation can all report the same failure. Never throws
 * and never touches the payment itself. Recurring charges are covered by the payment-update email instead.
 */
export async function sendPaymentFailedEmail(paymentId: string, churchId: string, options: FailureOptions = {}): Promise<boolean> {
  try {
    const payment = await prisma.payment.findFirst({ where: { id: paymentId, churchId } });
    if (!payment || (payment.status || "").toUpperCase() !== "FAILED") return false;
    const isResend = Boolean(options.actorUserId);
    if (payment.finixSubscriptionId && !isResend) return false;

    if (!isResend) {
      const alreadySent = await prisma.orgEmailLog.findFirst({
        where: { churchId, category: "PAYMENT_FAILED", relatedEntityId: paymentId, status: "SENT" },
        select: { id: true },
      });
      if (alreadySent) return false;
    }

    const [church, donor, link, instrument, transfer] = await Promise.all([
      prisma.church.findUnique({ where: { id: churchId } }),
      payment.donorId ? prisma.donor.findFirst({ where: { id: payment.donorId, churchId } }) : null,
      payment.givingLinkId ? prisma.givingLink.findFirst({ where: { id: payment.givingLinkId, churchId } }) : null,
      payment.finixPaymentInstrumentId
        ? prisma.finixPaymentInstrumentSnapshot.findUnique({ where: { finixPaymentInstrumentId: payment.finixPaymentInstrumentId } })
        : null,
      payment.finixTransferId ? prisma.finixTransfer.findUnique({ where: { finixTransferId: payment.finixTransferId } }) : null,
    ]);
    if (!church || !donor?.email) return false;

    const orgName = church.statementSenderName || church.name;
    const donorName = formatPersonName(donor.name || "there");
    const noun = church.paymentMode ? "payment" : "gift";
    const failureCode = options.failureCode ?? transfer?.failureCode ?? payment.failureCode ?? "";
    const last4 = instrument?.cardLast4 || instrument?.bankLast4;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://www.wgcpayments.com";
    const donationCents = payment.donationAmountCents ?? payment.amountCents;
    const retryUrl = link && link.status === "ACTIVE" ? `${appUrl}/g/${link.publicSlug}?amount=${donationCents}&retry=${payment.id}` : null;
    const contactEmail = church.supportEmail || church.primaryContactEmail || null;

    const rows: [string, string | null | undefined][] = [
      [church.paymentMode ? "Payment to" : "Gift to", orgName],
      ["For", link?.publicTitle],
      ["Fund", payment.fundName],
      ["Status", "Failed"],
      ["Payment ID", payment.finixTransferId || payment.id],
      ["Amount", `${formatCents(payment.amountCents)} USD`],
      ["Attempted on", payment.createdAt.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/Chicago" })],
      ["Reason", REASONS[failureCode.toUpperCase()] ?? GENERIC_REASON],
      ["Payment method", `${describeInstrumentType(payment.paymentMethodType)}${last4 ? ` •••• ${last4}` : ""}`],
    ];

    const table = rows
      .filter(([, value]) => value)
      .map(([label, value]) => `<tr><td style="padding:8px 12px 8px 0;border-bottom:1px solid #E2E8F0;vertical-align:top;white-space:nowrap;"><strong>${label}</strong></td><td style="padding:8px 0;border-bottom:1px solid #E2E8F0;word-break:break-word;">${escapeHtml(String(value))}</td></tr>`)
      .join("");

    const body = [
      `<p>Hi ${escapeHtml(donorName)},</p>`,
      `<p>Your ${noun} to <strong>${escapeHtml(orgName)}</strong> could not be completed. This is not a receipt.</p>`,
      `<table style="width:100%;text-align:left;border-collapse:collapse;font-size:14px;">${table}</table>`,
      retryUrl
        ? `<p>You can try again from the link below.</p><p style="text-align:center;"><a href="${retryUrl}" style="display:inline-block;padding:12px 24px;background:#0f172a;color:#fff;border-radius:8px;text-decoration:none;">Retry ${noun}</a></p>`
        : "",
      `<p>If you believe it should have gone through, please check with your bank or card provider before trying again.</p>`,
      contactEmail ? `<p>Questions? Write to <a href="mailto:${escapeHtml(contactEmail)}">${escapeHtml(contactEmail)}</a>.</p>` : "",
    ].join("\n");

    const result = await sendWgcEmail({
      to: donor.email,
      cc: options.additionalRecipients,
      replyTo: contactEmail ?? undefined,
      subject: `Your ${noun} to ${orgName} could not be completed`,
      title: "Your payment could not be completed",
      badgeText: "Payment Failed",
      badgeColor: "#DC2626",
      logoUrl: church.logoUrl || undefined,
      logoAlt: orgName,
      senderName: orgName,
      bodyHtml: body,
      log: {
        churchId,
        donorId: donor.id,
        recipientName: donorName,
        category: "PAYMENT_FAILED",
        relatedEntityType: "Payment",
        relatedEntityId: paymentId,
        createdByUserId: options.actorUserId ?? null,
        isResend,
      },
    });
    return result.success;
  } catch (err) {
    console.error(`Failed to send payment-failed email for payment ${paymentId}:`, err);
    return false;
  }
}
