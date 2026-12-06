import { prisma } from "@/lib/prisma";
import { findManyInChunks } from "@/lib/db/inChunks";
import type { Prisma } from "@prisma/client";

export type RevenueSourceKey = "EVENTS" | "CAMPAIGNS" | "GIVING_PAGES" | "OTHER";

export interface RevenueSourceRow {
  key: RevenueSourceKey;
  label: string;
  count: number;
  grossCents: number;
}

export interface RevenueBySource {
  rows: RevenueSourceRow[];
  totalCents: number;
  totalCount: number;
}

const LABELS: Record<RevenueSourceKey, string> = {
  EVENTS: "Events",
  CAMPAIGNS: "Fundraising campaigns",
  GIVING_PAGES: "Giving pages",
  OTHER: "Other (Take a Payment, invoices, etc.)",
};

/**
 * Splits succeeded payments by where the money came from, so the Payments
 * dashboard shows event revenue, fundraising-campaign revenue and giving-page
 * revenue side by side. Classification is by Payment.givingLinkId (every
 * event, campaign, team and fundraiser owns a dedicated GivingLink) plus
 * EventRegistration.paymentId; anything else with a giving link is a plain
 * giving page. `scope` must come from buildPaymentScope — never a client value.
 */
export const SOURCE_LABELS = LABELS;
export const SOURCE_KEYS = Object.keys(LABELS) as RevenueSourceKey[];

export type PaymentSourceClassifier = ((p: { id: string; givingLinkId: string | null }) => RevenueSourceKey) & {
  /** Payments that count as event revenue whatever their giving link. */
  eventPaymentIds: string[];
};

export async function buildSourceClassifier(churchId: string): Promise<PaymentSourceClassifier> {
  const [events, campaigns, teams, fundraisers, registrations] = await Promise.all([
    prisma.event.findMany({ where: { churchId, givingLinkId: { not: null } }, select: { givingLinkId: true } }),
    prisma.fundraisingCampaign.findMany({ where: { churchId, givingLinkId: { not: null } }, select: { givingLinkId: true } }),
    prisma.campaignTeam.findMany({ where: { campaign: { churchId }, givingLinkId: { not: null } }, select: { givingLinkId: true } }),
    prisma.campaignFundraiser.findMany({ where: { campaign: { churchId }, givingLinkId: { not: null } }, select: { givingLinkId: true } }),
    prisma.eventRegistration.findMany({ where: { churchId, paymentId: { not: null } }, select: { paymentId: true } }),
  ]);
  const ids = (list: { givingLinkId: string | null }[]) =>
    new Set(list.map((r) => r.givingLinkId).filter((v): v is string => Boolean(v)));
  const eventLinks = ids(events);
  const campaignLinks = new Set([...ids(campaigns), ...ids(teams), ...ids(fundraisers)]);
  const eventPaymentIds = new Set(registrations.map((r) => r.paymentId as string));
  const classify = (p: { id: string; givingLinkId: string | null }): RevenueSourceKey => {
    if (eventPaymentIds.has(p.id) || (p.givingLinkId && eventLinks.has(p.givingLinkId))) return "EVENTS";
    if (p.givingLinkId && campaignLinks.has(p.givingLinkId)) return "CAMPAIGNS";
    if (p.givingLinkId) return "GIVING_PAGES";
    return "OTHER";
  };
  return Object.assign(classify, { eventPaymentIds: [...eventPaymentIds] });
}

export async function getRevenueBySource(
  scope: Prisma.PaymentWhereInput,
  churchId: string,
  dateFilter?: { gte: Date; lte?: Date },
): Promise<RevenueBySource> {
  const where: Prisma.PaymentWhereInput = { ...scope, status: "SUCCEEDED", ...(dateFilter ? { createdAt: dateFilter } : {}) };
  // Totalled by the database, one row per giving link: an organization can have millions of payments.
  const [groups, classify] = await Promise.all([
    prisma.payment.groupBy({ by: ["givingLinkId"], where, _sum: { amountCents: true }, _count: { _all: true } }),
    buildSourceClassifier(churchId),
  ]);
  const totals: Record<RevenueSourceKey, { count: number; grossCents: number }> = {
    EVENTS: { count: 0, grossCents: 0 },
    CAMPAIGNS: { count: 0, grossCents: 0 },
    GIVING_PAGES: { count: 0, grossCents: 0 },
    OTHER: { count: 0, grossCents: 0 },
  };
  const add = (key: RevenueSourceKey, count: number, cents: number) => {
    totals[key].count += count;
    totals[key].grossCents += cents;
  };
  for (const g of groups) add(classify({ id: "", givingLinkId: g.givingLinkId }), g._count._all, g._sum.amountCents ?? 0);
  // Registration payments belong to events even when their link says otherwise.
  if (classify.eventPaymentIds.length) {
    const registered = await findManyInChunks(classify.eventPaymentIds, (chunk) =>
      prisma.payment.findMany({ where: { ...where, AND: [{ id: { in: chunk } }] }, select: { id: true, givingLinkId: true, amountCents: true } })
    );
    for (const p of registered) {
      add(classify({ id: "", givingLinkId: p.givingLinkId }), -1, -p.amountCents);
      add("EVENTS", 1, p.amountCents);
    }
  }
  const rows = SOURCE_KEYS.map((key) => ({ key, label: LABELS[key], ...totals[key] }));
  return {
    rows,
    totalCents: rows.reduce((s, r) => s + r.grossCents, 0),
    totalCount: rows.reduce((s, r) => s + r.count, 0),
  };
}
