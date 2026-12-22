import { onlyAttributed } from "@/lib/donors/attributedGifts";
import { findManyInChunks } from "@/lib/db/inChunks";
import { loadDonorGivingLinks, SQL_DONORS_ABOVE } from "@/lib/donors/donorTransferSql";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { loadDonorAggregatesBatch, type DonorAggregates, type DateRangeFilter } from "@/lib/donors/donorAggregates";
import { loadDonorRiskSignals } from "@/lib/donors/donorRiskSignals";
import { resolveDonorDisplayStatus, type DonorDisplayStatus } from "@/lib/donors/donorStatus";
import { normalizeEmail, normalizePhone } from "@/lib/donors/donorContact";
import { loadDonorSourceBadges, type DonorSourceBadge } from "@/lib/donors/donorSources";

/**
 * Aggregate-dependent filters/sorts (total donated, donation count, status,
 * recurring, has-refund/return/dispute/failed-payment) can't be expressed as
 * SQL on the Donor table itself since nothing is cached there — Donor
 * financials are always computed on read (see donorAggregates.ts) rather
 * than stored and risking drift. So this loader fetches a bounded candidate
 * set from the DB (base filters only), computes aggregates for that set in
 * one batch, then applies aggregate filters/sort/pagination in memory. This
 * mirrors the existing take-N-then-filter pattern already used by
 * loadDisputesList (take: 300) — the cap here is larger since Donors needs
 * real pagination controls, but the same honest tradeoff applies: an
 * organization with more than DONOR_CANDIDATE_CAP donors matching the base
 * filters will not see every one reflected in aggregate-based
 * filters/sorting. Not a client-side full-history load (this all happens in
 * one server request, one request-scoped batch of queries) and not silently
 * unbounded either.
 */
export const DONOR_CANDIDATE_CAP = 2000;

export interface DonorsListFilters {
  search?: string;
  createdDateFilter?: DateRangeFilter;
  firstDonationDateFilter?: DateRangeFilter;
  lastDonationDateFilter?: DateRangeFilter;
  donorStatus?: DonorDisplayStatus;
  recurringOnly?: boolean;
  paymentMethod?: "card" | "bank";
  minTotalDonatedCents?: number;
  maxTotalDonatedCents?: number;
  minDonationCount?: number;
  maxDonationCount?: number;
  fundId?: string;
  givingLinkId?: string;
  hasFailedPayment?: boolean;
  hasRefund?: boolean;
  hasBankReturn?: boolean;
  hasDispute?: boolean;
  hasActiveSubscription?: boolean;
  addressStatus?: "MISSING" | "UNVERIFIED" | "CONFIRMED";
  archivedStatus?: "active" | "archived" | "all";
  /** At least one active ExternalDonation (cash/check/Zelle/imported/etc.) —
   * does NOT exclude donors who also have WGC-processed donations, per the
   * explicit "External Donors filter should not exclude donors who also
   * paid through WGC" requirement. */
  hasExternalDonation?: boolean;
  /** At least one WGC/Finix-processed or charitable-invoice donation. */
  hasProcessedDonation?: boolean;
  /** Team-access Checkpoint 4A: undefined = organization scope (all
   * church donors). A non-null array restricts to exactly these donor IDs —
   * set from resolveScopedDonorIds(auth, viewScope) in scopes.ts, which
   * derives "does this donor have a Payment/FinixSubscription attributed to
   * the scoped user" (Donor itself has no ownerUserId/attributedUserId — a
   * donor can give through multiple team members' links, per the approved
   * spec). An empty array (not undefined) means the scoped user has zero
   * qualifying donors — that must exclude everything, not be treated as
   * "no filter." */
  donorIdIn?: string[] | null;
  /** Set with donorIdIn for a user-specific scope: totals, status and filters then count only that user's gifts. */
  attributedUserId?: string;
}

/** Filters the database applies itself. */
const SQL_FILTERS = new Set(["search", "createdDateFilter", "addressStatus", "archivedStatus", "donorIdIn", "attributedUserId"]);

export interface DonorsListSort {
  key: "createdAt" | "name" | "totalDonatedCents" | "donationCount" | "lastDonationAt" | "firstDonationAt";
  dir: "asc" | "desc";
}

export interface DonorListRow {
  donor: Prisma.DonorGetPayload<{}>;
  aggregates: DonorAggregates;
  status: DonorDisplayStatus;
  primaryInstrument: Prisma.FinixPaymentInstrumentSnapshotGetPayload<{}> | null;
  activeSubscriptionCount: number;
  givingLinkIds: string[];
  sources: DonorSourceBadge[];
}

export async function loadDonorsList(
  churchId: string,
  filters: DonorsListFilters,
  sort: DonorsListSort,
  page: number,
  pageSize: number,
) {
  const archivedStatus = filters.archivedStatus ?? "active";

  const where: Prisma.DonorWhereInput = {
    churchId,
    ...(archivedStatus === "active" ? { archivedAt: null } : {}),
    ...(archivedStatus === "archived" ? { archivedAt: { not: null } } : {}),
    ...(filters.createdDateFilter ? { createdAt: filters.createdDateFilter } : {}),
    ...(filters.donorIdIn ? { id: { in: filters.donorIdIn.slice(0, 30_000) } } : {}),
    ...(filters.addressStatus === "MISSING" ? { addressLine1: null } : {}),
    ...(filters.addressStatus === "UNVERIFIED" ? { addressLine1: { not: null }, addressVerified: "UNVERIFIED" } : {}),
    ...(filters.addressStatus === "CONFIRMED" ? { addressLine1: { not: null }, addressVerified: { in: ["CONFIRMED_BY_DONOR", "CONFIRMED_BY_ORG"] } } : {}),
  };

  if (filters.search) {
    const q = filters.search.trim();
    const normalizedEmailQuery = normalizeEmail(q);
    const normalizedPhoneQuery = normalizePhone(q);
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
      { phone: { contains: q } },
      { id: q },
      { finixIdentityId: q },
      ...(normalizedEmailQuery ? [{ normalizedEmail: normalizedEmailQuery }] : []),
      ...(normalizedPhoneQuery ? [{ normalizedPhone: normalizedPhoneQuery }] : []),
    ];
  }

  // Filters and sorts on totals can only be applied after computing them, over at most DONOR_CANDIDATE_CAP donors.
  // Everything else is paged by the database, so every donor is reachable however many there are.
  const needsTotals =
    (sort.key !== "createdAt" && sort.key !== "name") ||
    Object.entries(filters).some(([key, value]) => !SQL_FILTERS.has(key) && value !== undefined && value !== false);
  const orderBy: Prisma.DonorOrderByWithRelationInput[] = [sort.key === "name" && !needsTotals ? { name: sort.dir } : { createdAt: needsTotals ? "desc" : sort.dir }, { id: "asc" }];

  const [candidates, matching] = await Promise.all([
    prisma.donor.findMany({
      where,
      orderBy,
      skip: needsTotals ? 0 : (page - 1) * pageSize,
      take: needsTotals ? DONOR_CANDIDATE_CAP : pageSize,
    }),
    needsTotals ? Promise.resolve(null) : prisma.donor.count({ where }),
  ]);

  const donorIds = candidates.map((d) => d.id);
  const { attributedUserId } = filters;
  const [aggregatesMap, riskSignalsMap, allInstruments] = await Promise.all([
    loadDonorAggregatesBatch(donorIds, churchId, undefined, attributedUserId),
    loadDonorRiskSignals(donorIds, churchId, attributedUserId),
    donorIds.length
      ? findManyInChunks(donorIds, (chunk) => prisma.finixPaymentInstrumentSnapshot.findMany({
          where: { churchId, donorId: { in: chunk } },
          orderBy: { updatedAtFinix: "desc" },
        }))
      : Promise.resolve([]),
  ]);
  const sourcesMap = await loadDonorSourceBadges(donorIds, churchId, aggregatesMap, attributedUserId);

  // A user-specific view shows only the cards and bank accounts used for that user's own gifts.
  let instruments = allInstruments;
  if (attributedUserId && allInstruments.length > 0) {
    const used = await findManyInChunks(allInstruments.map((i) => i.finixPaymentInstrumentId), (chunk) => prisma.finixTransfer.findMany({
      where: { churchId, finixPaymentInstrumentId: { in: chunk } },
      select: { finixTransferId: true, finixPaymentInstrumentId: true },
    }));
    const own = new Set((await onlyAttributed(churchId, used, attributedUserId)).map((t) => t.finixPaymentInstrumentId));
    instruments = allInstruments.filter((i) => own.has(i.finixPaymentInstrumentId));
  }

  const instrumentsByDonor = new Map<string, typeof instruments>();
  for (const i of instruments) {
    if (!i.donorId) continue;
    const list = instrumentsByDonor.get(i.donorId) ?? [];
    list.push(i);
    instrumentsByDonor.set(i.donorId, list);
  }

  // Giving-link attribution is resolved via FinixTransfer -> instrument ->
  // donor -> Payment.givingLinkId (Payment.donorId itself is unreliable —
  // see donorAggregates.ts for why), only needed here for the givingLinkId
  // filter (donorAggregates already computes the count the same way).
  const instrumentToDonor = new Map(instruments.map((i) => [i.finixPaymentInstrumentId, i.donorId!]));
  const instrumentIds = [...instrumentToDonor.keys()];
  const givingLinksByDonor = new Map<string, Set<string>>();
  if (donorIds.length > SQL_DONORS_ABOVE) {
    for (const { donor, link } of await loadDonorGivingLinks(churchId, donorIds, attributedUserId)) {
      givingLinksByDonor.set(donor, (givingLinksByDonor.get(donor) ?? new Set()).add(link));
    }
  } else if (instrumentIds.length > 0) {
    const transfers = await onlyAttributed(churchId, await findManyInChunks(instrumentIds, (chunk) => prisma.finixTransfer.findMany({
      where: { churchId, finixPaymentInstrumentId: { in: chunk } },
      select: { finixTransferId: true, finixPaymentInstrumentId: true },
    })), attributedUserId);
    const transferIdToDonor = new Map<string, string>();
    for (const t of transfers) {
      const donorId = t.finixPaymentInstrumentId ? instrumentToDonor.get(t.finixPaymentInstrumentId) : undefined;
      if (donorId) transferIdToDonor.set(t.finixTransferId, donorId);
    }
    const transferIds = [...transferIdToDonor.keys()];
    const givingLinkPayments = transferIds.length
      ? await findManyInChunks(transferIds, (chunk) => prisma.payment.findMany({
          where: { churchId, finixTransferId: { in: chunk }, givingLinkId: { not: null } },
          select: { finixTransferId: true, givingLinkId: true },
        }))
      : [];
    for (const p of givingLinkPayments) {
      const donorId = p.finixTransferId ? transferIdToDonor.get(p.finixTransferId) : undefined;
      if (!donorId || !p.givingLinkId) continue;
      const set = givingLinksByDonor.get(donorId) ?? new Set();
      set.add(p.givingLinkId);
      givingLinksByDonor.set(donorId, set);
    }
  }

  let rows: DonorListRow[] = candidates.map((donor) => {
    const aggregates = aggregatesMap.get(donor.id)!;
    const riskInput = riskSignalsMap.get(donor.id)!;
    return {
      donor,
      aggregates,
      status: resolveDonorDisplayStatus(riskInput),
      primaryInstrument: instrumentsByDonor.get(donor.id)?.[0] ?? null,
      activeSubscriptionCount: aggregates.activeSubscriptionCount,
      givingLinkIds: [...(givingLinksByDonor.get(donor.id) ?? [])],
      sources: sourcesMap.get(donor.id) ?? [],
    };
  });

  rows = rows.filter((r) => {
    if (filters.donorStatus && r.status !== filters.donorStatus) return false;
    if (filters.recurringOnly && r.activeSubscriptionCount === 0) return false;
    if (filters.paymentMethod === "card" && !r.primaryInstrument?.cardLast4) return false;
    if (filters.paymentMethod === "bank" && !r.primaryInstrument?.bankLast4) return false;
    if (filters.minTotalDonatedCents != null && r.aggregates.totalDonatedCents < filters.minTotalDonatedCents) return false;
    if (filters.maxTotalDonatedCents != null && r.aggregates.totalDonatedCents > filters.maxTotalDonatedCents) return false;
    if (filters.minDonationCount != null && r.aggregates.donationCount < filters.minDonationCount) return false;
    if (filters.maxDonationCount != null && r.aggregates.donationCount > filters.maxDonationCount) return false;
    if (filters.givingLinkId && !r.givingLinkIds.includes(filters.givingLinkId)) return false;
    if (filters.hasFailedPayment && r.aggregates.failedPaymentCount === 0) return false;
    if (filters.hasRefund && r.aggregates.refundCount === 0) return false;
    if (filters.hasBankReturn && r.aggregates.bankReturnCount === 0) return false;
    if (filters.hasDispute && r.aggregates.disputeCount === 0) return false;
    if (filters.hasActiveSubscription && r.activeSubscriptionCount === 0) return false;
    if (filters.hasExternalDonation && r.aggregates.externalDonationCount === 0) return false;
    if (filters.hasProcessedDonation && r.aggregates.donationCount - r.aggregates.externalDonationCount <= 0) return false;
    if (filters.firstDonationDateFilter) {
      const d = r.aggregates.firstDonationAt;
      if (!d) return false;
      if (d < filters.firstDonationDateFilter.gte) return false;
      if (filters.firstDonationDateFilter.lte && d > filters.firstDonationDateFilter.lte) return false;
    }
    if (filters.lastDonationDateFilter) {
      const d = r.aggregates.lastDonationAt;
      if (!d) return false;
      if (d < filters.lastDonationDateFilter.gte) return false;
      if (filters.lastDonationDateFilter.lte && d > filters.lastDonationDateFilter.lte) return false;
    }
    return true;
  });

  if (matching !== null) return { rows, totalCount: matching, page, pageSize, candidateCapReached: false };

  rows.sort((a, b) => {
    let av: number, bv: number;
    switch (sort.key) {
      case "name":
        return sort.dir === "asc"
          ? (a.donor.name || "").localeCompare(b.donor.name || "")
          : (b.donor.name || "").localeCompare(a.donor.name || "");
      case "totalDonatedCents":
        av = a.aggregates.totalDonatedCents;
        bv = b.aggregates.totalDonatedCents;
        break;
      case "donationCount":
        av = a.aggregates.donationCount;
        bv = b.aggregates.donationCount;
        break;
      case "lastDonationAt":
        av = a.aggregates.lastDonationAt?.getTime() ?? 0;
        bv = b.aggregates.lastDonationAt?.getTime() ?? 0;
        break;
      case "firstDonationAt":
        av = a.aggregates.firstDonationAt?.getTime() ?? 0;
        bv = b.aggregates.firstDonationAt?.getTime() ?? 0;
        break;
      default:
        av = a.donor.createdAt.getTime();
        bv = b.donor.createdAt.getTime();
    }
    return sort.dir === "asc" ? av - bv : bv - av;
  });

  const totalCount = rows.length;
  const paged = rows.slice((page - 1) * pageSize, page * pageSize);

  return { rows: paged, totalCount, page, pageSize, candidateCapReached: candidates.length === DONOR_CANDIDATE_CAP };
}
