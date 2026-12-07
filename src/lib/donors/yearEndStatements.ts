import { withoutEventFees } from "@/lib/eventRegistration/eventFees";
import { resolveYearRange } from "@/lib/dateRangePresets";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { findManyInChunks } from "@/lib/db/inChunks";
import { prisma } from "@/lib/prisma";
import { isValidEmail } from "@/lib/donors/donorContact";
import { computeRecordedContributionAmountCents } from "@/lib/giving/goodsServices";
import { RECEIPT_METHOD_LABELS, SOURCE_LABELS, isExcludedFromTotals, type ExternalPaymentMethod } from "@/lib/donations/externalDonationTypes";
import { calculateCharitablePortionForPayment, type InvoiceClassification } from "@/lib/invoices/invoiceClassification";

/** A statement can't be generated/sent with confidence until the donor has a valid email and a resolvable display name (anonymous donors are exempt from the name check by design). */
export function hasMissingStatementInfo(donor: { email: string | null; name: string | null }, displayName: string, isAnonymous: boolean): boolean {
  return !donor.email || !isValidEmail(donor.email) || (displayName === "—" && !isAnonymous);
}

/**
 * WGC does not calculate taxes and does not provide tax advice. This
 * service only summarizes donations recorded during a calendar year for a
 * donor's own record-keeping — nothing here computes a deduction, taxable
 * income, or filing value.
 */
export interface StatementLine {
  paymentId: string | null;
  externalDonationId?: string | null;
  invoicePaymentId?: string | null;
  invoiceNumber?: string | null;
  transferId: string;
  donationDate: Date;
  reference: string;
  fundName: string | null;
  grossAmountCents: number;
  donorCoveredFeeCents: number;
  refundedAmountCents: number;
  returnedAmountCents: number;
  finalRecordedAmountCents: number;
  paymentMethodLabel: string;
  source?: string;
  goodsServicesProvided: boolean;
  goodsServicesDescription: string | null;
  goodsServicesFairMarketValueCents: number | null;
  recordedContributionAmountCents: number;
}

export interface StatementCalculation {
  taxYear: number;
  donationCount: number;
  grossDonatedCents: number;
  refundedAmountCents: number;
  returnedAmountCents: number;
  recordedTotalCents: number;
  totalGoodsServicesValueCents: number;
  totalRecordedContributionAmountCents: number;
  lines: StatementLine[];
}

/** The tax year in the organization's time zone. Offline gifts carry a calendar date, so they use calendar bounds. */
async function yearBounds(churchId: string, taxYear: number) {
  const range = resolveYearRange(taxYear, await getOrgTimeZone(churchId));
  const gte = range.from!;
  const lte = new Date(range.to!.getTime() + 999);
  return { gte, lte, calendar: { gte: new Date(Date.UTC(taxYear, 0, 1)), lte: new Date(Date.UTC(taxYear, 11, 31, 23, 59, 59, 999)) } };
}

/**
 * Computes the year-end donation summary for one donor. Eligibility:
 * completed successful donations only — excludes failed/canceled/pending/
 * voided/fully-refunded/fully-returned records. A partial refund or ACH
 * return reduces the recorded amount for that line but does not remove it
 * from the statement. Open disputes are never subtracted; only a
 * confirmed, recorded reversal (a real refund/return record) reduces the
 * total — there is no separate "lost dispute" adjustment path since this
 * app already represents a confirmed dispute loss as a real reversal.
 */
export async function computeYearEndStatement(donorId: string, churchId: string, taxYear: number): Promise<StatementCalculation> {
  const { gte, lte, calendar } = await yearBounds(churchId, taxYear);

  const externalLines = await computeExternalDonationLines(donorId, churchId, calendar.gte, calendar.lte);
  const invoicePaymentLines = await computeInvoicePaymentLines(donorId, churchId, gte, lte);

  const instruments = await prisma.finixPaymentInstrumentSnapshot.findMany({
    where: { churchId, donorId },
    select: { finixPaymentInstrumentId: true, cardBrand: true, cardLast4: true, bankLast4: true },
  });
  const instrumentIds = instruments.map((i) => i.finixPaymentInstrumentId);
  const instrumentById = new Map(instruments.map((i) => [i.finixPaymentInstrumentId, i]));
  if (instrumentIds.length === 0) {
    const externalTotal = externalLines.reduce((s, l) => s + l.finalRecordedAmountCents, 0);
    const invoiceTotal = invoicePaymentLines.reduce((s, l) => s + l.finalRecordedAmountCents, 0);
    const invoiceRecordedTotal = invoicePaymentLines.reduce((s, l) => s + l.recordedContributionAmountCents, 0);
    const combinedLines = [...externalLines, ...invoicePaymentLines].sort((a, b) => a.donationDate.getTime() - b.donationDate.getTime());
    return {
      taxYear,
      donationCount: combinedLines.length,
      grossDonatedCents: externalTotal + invoiceTotal,
      refundedAmountCents: invoicePaymentLines.reduce((s, l) => s + l.refundedAmountCents, 0),
      returnedAmountCents: 0,
      recordedTotalCents: externalTotal + invoiceTotal,
      totalGoodsServicesValueCents: 0,
      totalRecordedContributionAmountCents: externalTotal + invoiceRecordedTotal,
      lines: combinedLines,
    };
  }

  const transfers = await withoutEventFees(churchId, await prisma.finixTransfer.findMany({
    where: { churchId, finixPaymentInstrumentId: { in: instrumentIds }, state: "SUCCEEDED", createdAtFinix: { gte, lte } },
    orderBy: { createdAtFinix: "asc" },
  }));
  const transferIds = transfers.map((t) => t.finixTransferId);

  const [refunds, returns, payments] = await Promise.all([
    transferIds.length
      ? prisma.finixRefundOrReversal.findMany({ where: { churchId, finixOriginalTransferId: { in: transferIds }, state: "SUCCEEDED" }, select: { finixOriginalTransferId: true, amountCents: true } })
      : Promise.resolve([]),
    transferIds.length
      ? prisma.bankReturn.findMany({ where: { churchId, originalTransferId: { in: transferIds } }, select: { originalTransferId: true, amountCents: true } })
      : Promise.resolve([]),
    transferIds.length
      ? prisma.payment.findMany({
          where: { churchId, finixTransferId: { in: transferIds } },
          select: {
            id: true,
            finixTransferId: true,
            fundId: true,
            feeCoveredCents: true,
            goodsServicesProvided: true,
            goodsServicesDescription: true,
            goodsServicesFairMarketValueCents: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const refundByTransfer = new Map<string, number>();
  for (const r of refunds) refundByTransfer.set(r.finixOriginalTransferId!, (refundByTransfer.get(r.finixOriginalTransferId!) ?? 0) + (r.amountCents ?? 0));
  const returnByTransfer = new Map<string, number>();
  for (const r of returns) returnByTransfer.set(r.originalTransferId!, (returnByTransfer.get(r.originalTransferId!) ?? 0) + (r.amountCents ?? 0));
  const paymentByTransfer = new Map(payments.map((p) => [p.finixTransferId!, p]));

  const fundIds = payments.map((p) => p.fundId).filter((id): id is string => Boolean(id));
  const funds = fundIds.length ? await prisma.fund.findMany({ where: { id: { in: fundIds }, churchId } }) : [];
  const fundById = new Map(funds.map((f) => [f.id, f.name]));

  const lines: StatementLine[] = [];
  let grossDonatedCents = 0;
  let refundedAmountCents = 0;
  let returnedAmountCents = 0;
  let totalGoodsServicesValueCents = 0;
  let totalRecordedContributionAmountCents = 0;

  for (const t of transfers) {
    const gross = t.amountCents ?? 0;
    const refunded = refundByTransfer.get(t.finixTransferId) ?? 0;
    const returned = returnByTransfer.get(t.finixTransferId) ?? 0;
    const final = gross - refunded - returned;

    // Fully refunded or fully returned — excluded from the statement
    // entirely, not shown as a zero-amount line.
    if (final <= 0) continue;

    const instrument = t.finixPaymentInstrumentId ? instrumentById.get(t.finixPaymentInstrumentId) : undefined;
    const payment = paymentByTransfer.get(t.finixTransferId);

    const goodsServicesProvided = payment?.goodsServicesProvided ?? false;
    const fairMarketValueCents = goodsServicesProvided ? payment?.goodsServicesFairMarketValueCents ?? 0 : 0;
    const recordedContributionAmountCents = goodsServicesProvided ? computeRecordedContributionAmountCents(final, fairMarketValueCents) : final;

    lines.push({
      paymentId: payment?.id ?? null,
      transferId: t.finixTransferId,
      donationDate: t.createdAtFinix!,
      reference: t.finixTransferId,
      fundName: payment?.fundId ? fundById.get(payment.fundId) ?? null : null,
      grossAmountCents: gross,
      donorCoveredFeeCents: payment?.feeCoveredCents ?? 0,
      refundedAmountCents: refunded,
      returnedAmountCents: returned,
      finalRecordedAmountCents: final,
      paymentMethodLabel: instrument?.cardBrand
        ? `${instrument.cardBrand} •••• ${instrument.cardLast4 ?? ""}`
        : instrument?.bankLast4
          ? `Bank •••• ${instrument.bankLast4}`
          : "—",
      goodsServicesProvided,
      goodsServicesDescription: goodsServicesProvided ? payment?.goodsServicesDescription ?? null : null,
      goodsServicesFairMarketValueCents: goodsServicesProvided ? payment?.goodsServicesFairMarketValueCents ?? null : null,
      recordedContributionAmountCents,
    });

    grossDonatedCents += gross;
    refundedAmountCents += refunded;
    returnedAmountCents += returned;
    totalGoodsServicesValueCents += fairMarketValueCents;
    totalRecordedContributionAmountCents += recordedContributionAmountCents;
  }

  const externalTotal = externalLines.reduce((s, l) => s + l.finalRecordedAmountCents, 0);
  const invoiceTotal = invoicePaymentLines.reduce((s, l) => s + l.finalRecordedAmountCents, 0);
  const invoiceRecordedTotal = invoicePaymentLines.reduce((s, l) => s + l.recordedContributionAmountCents, 0);
  const invoiceRefundedTotal = invoicePaymentLines.reduce((s, l) => s + l.refundedAmountCents, 0);
  const allLines = [...lines, ...externalLines, ...invoicePaymentLines].sort((a, b) => a.donationDate.getTime() - b.donationDate.getTime());

  return {
    taxYear,
    donationCount: allLines.length,
    totalGoodsServicesValueCents,
    totalRecordedContributionAmountCents: totalRecordedContributionAmountCents + externalTotal + invoiceRecordedTotal,
    grossDonatedCents: grossDonatedCents + externalTotal + invoiceTotal,
    refundedAmountCents: refundedAmountCents + invoiceRefundedTotal,
    returnedAmountCents,
    recordedTotalCents: grossDonatedCents - refundedAmountCents - returnedAmountCents + externalTotal + invoiceTotal,
    lines: allLines,
  };
}

/** Record External Donation lines for a donor's statement — never a Finix
 * transfer, so this is a wholly separate query, merged into the same
 * statement rather than routed through the transfer/refund/return logic
 * above (which doesn't apply to money WGC never processed). */
async function computeExternalDonationLines(donorId: string, churchId: string, gte: Date, lte: Date): Promise<StatementLine[]> {
  const rows = await prisma.externalDonation.findMany({
    where: { churchId, donorId, includeInAnnualStatement: true, donationDate: { gte, lte } },
    orderBy: { donationDate: "asc" },
  });

  return rows
    .filter((d) => !isExcludedFromTotals(d.status, d.depositStatus))
    .map((d) => ({
      paymentId: null,
      externalDonationId: d.id,
      transferId: `external:${d.id}`,
      donationDate: d.donationDate,
      reference: d.externalTransactionId || d.confirmationNumber || d.checkNumber || d.id,
      fundName: d.fundName,
      grossAmountCents: d.donationAmountCents,
      donorCoveredFeeCents: 0,
      refundedAmountCents: 0,
      returnedAmountCents: 0,
      finalRecordedAmountCents: d.donationAmountCents,
      paymentMethodLabel:
        d.paymentMethod === "OTHER" ? d.otherPaymentMethodName || "Other" : RECEIPT_METHOD_LABELS[d.paymentMethod as ExternalPaymentMethod],
      source: SOURCE_LABELS[d.source as keyof typeof SOURCE_LABELS],
      goodsServicesProvided: false,
      goodsServicesDescription: null,
      goodsServicesFairMarketValueCents: null,
      recordedContributionAmountCents: d.donationAmountCents,
    }));
}

/**
 * Invoice payment lines for a donor's statement. Only invoices explicitly
 * linked to this donor (Invoice.linkedDonorId — never inferred/auto-matched,
 * per the invoicing system's "Client is a separate identity from Donor"
 * rule) and classified CHARITABLE_DONATION or PARTIAL_DONATION are
 * considered; a GOODS_OR_SERVICES invoice is a commercial transaction, not
 * a donation, and never appears here regardless of who paid it. Both FINIX
 * and OFFLINE (cash/check recorded by the merchant) payment sources count
 * — "successfully completed" isn't limited to card/ACH.
 *
 * Fee-coverage treatment: mirrors this file's own existing precedent for
 * Finix donations, where a donor-covered fee (`t.amountCents`, which
 * already includes the supplemental fee) flows straight into
 * `finalRecordedAmountCents` with no special exclusion — the fee is
 * additional money given to the organization with nothing received in
 * return, so it counts the same way here. `recordedContributionAmountCents`
 * further narrows this to only the classification's charitable-eligible
 * share of the *principal* (via calculateCharitablePortionForPayment,
 * the exact same helper the invoice payment routes use — never a second
 * eligibility calculation) plus the full fee contribution, since covering
 * a processing fee is never "goods or services."
 */
async function computeInvoicePaymentLines(donorId: string, churchId: string, gte: Date, lte: Date): Promise<StatementLine[]> {
  const invoices = await prisma.invoice.findMany({
    where: { churchId, linkedDonorId: donorId, classification: { in: ["CHARITABLE_DONATION", "PARTIAL_DONATION"] } },
    select: { id: true, invoiceNumber: true, classification: true, totalCents: true, charitablePortionCents: true },
  });
  if (invoices.length === 0) return [];
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));

  const payments = await prisma.invoicePayment.findMany({
    where: {
      churchId,
      invoiceId: { in: invoices.map((i) => i.id) },
      status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] },
      createdAt: { gte, lte },
    },
    orderBy: { createdAt: "asc" },
  });

  return payments
    .map((p) => {
    const invoice = invoiceById.get(p.invoiceId)!;
    const netPrincipalCents = Math.max(0, p.grossAmountCents - p.refundedCents);
    const netFeeCents = p.customerCoveredFee ? Math.max(0, p.feeContributionCents - p.feeContributionRefundedCents) : 0;
    const eligiblePrincipalCents = calculateCharitablePortionForPayment({
      classification: invoice.classification as InvoiceClassification,
      totalCents: invoice.totalCents,
      charitablePortionCents: invoice.charitablePortionCents,
      paymentGrossCents: netPrincipalCents,
    });

    return {
      paymentId: null,
      invoicePaymentId: p.id,
      invoiceNumber: invoice.invoiceNumber,
      transferId: p.finixTransferId || `invoice-payment:${p.id}`,
      donationDate: p.createdAt,
      reference: p.finixTransferId || p.offlineReferenceNumber || p.id,
      fundName: null,
      grossAmountCents: netPrincipalCents,
      donorCoveredFeeCents: netFeeCents,
      refundedAmountCents: p.refundedCents,
      returnedAmountCents: 0,
      finalRecordedAmountCents: netPrincipalCents + netFeeCents,
      paymentMethodLabel: p.method.replace(/_/g, " "),
      source: p.source === "OFFLINE" ? "Invoice (Offline)" : "Invoice",
      goodsServicesProvided: false,
      goodsServicesDescription: null,
      goodsServicesFairMarketValueCents: null,
      recordedContributionAmountCents: eligiblePrincipalCents + netFeeCents,
    };
    })
    // A fully-refunded principal with an untouched fee contribution is a
    // real, if unusual, case (see feeContributionRefundedCents' own doc
    // comment) — only drop the line when there's truly nothing left to
    // record, matching the "fully refunded excluded entirely" rule used
    // for Finix transfers above.
    .filter((l) => l.finalRecordedAmountCents > 0);
}

/** All donors in the organization with at least one qualifying donation in
 * the given year — Finix-processed OR a Record External Donation entry
 * (cash, check, Cash App, etc.) with includeInAnnualStatement=true. A donor
 * with only external donations and no Finix payment instrument is still
 * offered statement generation. */
export async function findEligibleDonorsForYear(churchId: string, taxYear: number): Promise<{ donorId: string; donationCount: number; recordedTotalCents: number }[]> {
  const { gte, lte, calendar } = await yearBounds(churchId, taxYear);
  const byDonor = new Map<string, { count: number; total: number }>();

  const instruments = await prisma.finixPaymentInstrumentSnapshot.findMany({
    where: { churchId, donorId: { not: null } },
    select: { finixPaymentInstrumentId: true, donorId: true },
  });
  const instrumentToDonor = new Map(instruments.map((i) => [i.finixPaymentInstrumentId, i.donorId!]));
  const instrumentIds = [...instrumentToDonor.keys()];

  if (instrumentIds.length > 0) {
    const transfers = await withoutEventFees(churchId, await findManyInChunks(instrumentIds, (chunk) => prisma.finixTransfer.findMany({
      where: { churchId, finixPaymentInstrumentId: { in: chunk }, state: "SUCCEEDED", createdAtFinix: { gte, lte } },
      select: { finixTransferId: true, finixPaymentInstrumentId: true, amountCents: true },
    })));
    const transferIds = transfers.map((t) => t.finixTransferId);

    const [refunds, returns] = await Promise.all([
      transferIds.length ? findManyInChunks(transferIds, (chunk) => prisma.finixRefundOrReversal.findMany({ where: { churchId, finixOriginalTransferId: { in: chunk }, state: "SUCCEEDED" }, select: { finixOriginalTransferId: true, amountCents: true } })) : Promise.resolve([]),
      transferIds.length ? findManyInChunks(transferIds, (chunk) => prisma.bankReturn.findMany({ where: { churchId, originalTransferId: { in: chunk } }, select: { originalTransferId: true, amountCents: true } })) : Promise.resolve([]),
    ]);
    const refundByTransfer = new Map<string, number>();
    for (const r of refunds) refundByTransfer.set(r.finixOriginalTransferId!, (refundByTransfer.get(r.finixOriginalTransferId!) ?? 0) + (r.amountCents ?? 0));
    const returnByTransfer = new Map<string, number>();
    for (const r of returns) returnByTransfer.set(r.originalTransferId!, (returnByTransfer.get(r.originalTransferId!) ?? 0) + (r.amountCents ?? 0));

    for (const t of transfers) {
      const donorId = t.finixPaymentInstrumentId ? instrumentToDonor.get(t.finixPaymentInstrumentId) : undefined;
      if (!donorId) continue;
      const final = (t.amountCents ?? 0) - (refundByTransfer.get(t.finixTransferId) ?? 0) - (returnByTransfer.get(t.finixTransferId) ?? 0);
      if (final <= 0) continue;
      const acc = byDonor.get(donorId) ?? { count: 0, total: 0 };
      acc.count += 1;
      acc.total += final;
      byDonor.set(donorId, acc);
    }
  }

  const externalDonations = await prisma.externalDonation.findMany({
    where: { churchId, donorId: { not: null }, includeInAnnualStatement: true, donationDate: calendar },
    select: { donorId: true, donationAmountCents: true, status: true, depositStatus: true },
  });
  for (const d of externalDonations) {
    if (!d.donorId || isExcludedFromTotals(d.status, d.depositStatus)) continue;
    const acc = byDonor.get(d.donorId) ?? { count: 0, total: 0 };
    acc.count += 1;
    acc.total += d.donationAmountCents;
    byDonor.set(d.donorId, acc);
  }

  // A donor whose only activity this year was a linked invoice payment
  // (no Finix instrument, no external-donation entry) must still surface
  // here — otherwise "Generate statements for all eligible donors" would
  // silently skip them.
  const linkedInvoices = await prisma.invoice.findMany({
    where: { churchId, linkedDonorId: { not: null }, classification: { in: ["CHARITABLE_DONATION", "PARTIAL_DONATION"] } },
    select: { id: true, linkedDonorId: true, classification: true, totalCents: true, charitablePortionCents: true },
  });
  if (linkedInvoices.length > 0) {
    const invoiceById = new Map(linkedInvoices.map((i) => [i.id, i]));
    const invoicePayments = await findManyInChunks(linkedInvoices.map((i) => i.id), (chunk) => prisma.invoicePayment.findMany({
      where: { churchId, invoiceId: { in: chunk }, status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] }, createdAt: { gte, lte } },
      select: { invoiceId: true, grossAmountCents: true, refundedCents: true, feeContributionCents: true, feeContributionRefundedCents: true, customerCoveredFee: true },
    }));
    for (const p of invoicePayments) {
      const invoice = invoiceById.get(p.invoiceId);
      if (!invoice?.linkedDonorId) continue;
      const netPrincipalCents = Math.max(0, p.grossAmountCents - p.refundedCents);
      const netFeeCents = p.customerCoveredFee ? Math.max(0, p.feeContributionCents - p.feeContributionRefundedCents) : 0;
      const final = netPrincipalCents + netFeeCents;
      if (final <= 0) continue;
      const acc = byDonor.get(invoice.linkedDonorId) ?? { count: 0, total: 0 };
      acc.count += 1;
      acc.total += final;
      byDonor.set(invoice.linkedDonorId, acc);
    }
  }

  return [...byDonor.entries()].map(([donorId, v]) => ({ donorId, donationCount: v.count, recordedTotalCents: v.total }));
}
