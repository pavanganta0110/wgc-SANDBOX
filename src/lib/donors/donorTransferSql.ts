import { notEventFeeSql } from "@/lib/eventRegistration/eventFees";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { DateRangeFilter } from "@/lib/donors/donorAggregates";

/**
 * For large organizations: the same donor totals as the row-by-row code in donorAggregates.ts and donorAnalytics.ts,
 * added up by the database instead of loading every transfer into the app. The rules must stay identical: a transfer
 * belongs to the donor of its payment instrument; refunds, bank returns and disputes follow the transfer, whatever
 * their own date.
 */

/** Above these sizes the totals are added up in the database. */
export const SQL_DONORS_ABOVE = 2_000;
export const SQL_INSTRUMENTS_ABOVE = 5_000;

export type TransferScope = {
  churchId: string;
  /** Omitted = every donor in the organization. */
  donorIds?: string[];
  dateFilter?: DateRangeFilter;
  attributedUserId?: string;
  givingLinkIds?: string[];
  /** Only SUCCEEDED transfers (and what follows from them). */
  succeededOnly?: boolean;
};

// Columns are UTC timestamps without a zone; the session's own time zone must not shift the comparison.
const utc = (d: Date) => Prisma.sql`(${d.toISOString()}::timestamptz at time zone 'UTC')`;

/** Limits "FinixTransfer" t to the gifts credited to one team member. */
const creditedTo = (churchId: string, attributedUserId?: string) =>
  attributedUserId
    ? Prisma.sql`and t."finixTransferId" in (select p."finixTransferId" from "Payment" p where p."churchId" = ${churchId} and p."finixTransferId" is not null and p."attributedUserId" = ${attributedUserId})`
    : Prisma.empty;

function transfers(scope: TransferScope) {
  const { churchId, donorIds, dateFilter, attributedUserId, givingLinkIds, succeededOnly } = scope;
  const byLink = Boolean(givingLinkIds?.length);
  return Prisma.sql`
    select t."finixTransferId" as tid, i."donorId" as donor, coalesce(t."amountCents", 0) as amount,
           upper(coalesce(t."state", '')) as state, t."state" as raw_state, t."createdAtFinix" as at
    from "FinixPaymentInstrumentSnapshot" i
    join "FinixTransfer" t on t."finixPaymentInstrumentId" = i."finixPaymentInstrumentId" and t."churchId" = ${churchId}
    where i."churchId" = ${churchId} and i."donorId" is not null
    ${notEventFeeSql(churchId)}
    ${succeededOnly ? Prisma.sql`and t."state" = 'SUCCEEDED'` : Prisma.empty}
    ${donorIds ? Prisma.sql`and i."donorId" = any(${donorIds}::text[])` : Prisma.empty}
    ${dateFilter?.gte ? Prisma.sql`and t."createdAtFinix" >= ${utc(dateFilter.gte)}` : Prisma.empty}
    ${dateFilter?.lte ? Prisma.sql`and t."createdAtFinix" <= ${utc(dateFilter.lte)}` : Prisma.empty}
    ${
      byLink || attributedUserId
        ? Prisma.sql`and t."finixTransferId" in (
            select p."finixTransferId" from "Payment" p
            where p."churchId" = ${churchId} and p."finixTransferId" is not null
            ${byLink ? Prisma.sql`and p."givingLinkId" = any(${givingLinkIds}::text[])` : Prisma.empty}
            ${attributedUserId ? Prisma.sql`and p."attributedUserId" = ${attributedUserId}` : Prisma.empty}
          )`
        : Prisma.empty
    }`;
}

export type DonorTransferTotals = {
  donor: string;
  total: number;
  count: number;
  largest: number;
  first: Date | null;
  last: Date | null;
  failed: number;
  refunded: number;
  refunds: number;
  returned: number;
  returns: number;
  disputed: number;
  disputes: number;
  links: number;
};

export function loadDonorTransferTotals(scope: TransferScope): Promise<DonorTransferTotals[]> {
  const { churchId } = scope;
  return prisma.$queryRaw<DonorTransferTotals[]>`
    with t as materialized (${transfers(scope)}),
    gifts as (
      select donor,
             coalesce(sum(amount) filter (where state = 'SUCCEEDED'), 0)::float8 as total,
             (count(*) filter (where state = 'SUCCEEDED'))::int as count,
             greatest(coalesce(max(amount) filter (where state = 'SUCCEEDED'), 0), 0)::float8 as largest,
             min(at) filter (where state = 'SUCCEEDED') as first,
             max(at) filter (where state = 'SUCCEEDED') as last,
             (count(*) filter (where state = 'FAILED'))::int as failed
      from t group by donor
    ),
    refunded as (
      select t.donor, coalesce(sum(r."amountCents"), 0)::float8 as amount, count(*)::int as n
      from t join "FinixRefundOrReversal" r on r."finixOriginalTransferId" = t.tid and r."churchId" = ${churchId} and r."state" = 'SUCCEEDED'
      group by t.donor
    ),
    returned as (
      select t.donor, coalesce(sum(r."amountCents"), 0)::float8 as amount, count(*)::int as n
      from t join "BankReturn" r on r."originalTransferId" = t.tid and r."churchId" = ${churchId}
      group by t.donor
    ),
    disputed as (
      select t.donor, coalesce(sum(d."amountCents"), 0)::float8 as amount, count(*)::int as n
      from t join "FinixDispute" d on d."finixTransferId" = t.tid and d."churchId" = ${churchId}
      group by t.donor
    ),
    links as (
      select t.donor, count(distinct p."givingLinkId")::int as n
      from t join "Payment" p on p."finixTransferId" = t.tid and p."churchId" = ${churchId} and p."givingLinkId" is not null
      group by t.donor
    )
    select g.donor, g.total, g.count, g.largest, g.first, g.last, g.failed,
           coalesce(rf.amount, 0)::float8 as refunded, coalesce(rf.n, 0)::int as refunds,
           coalesce(rt.amount, 0)::float8 as returned, coalesce(rt.n, 0)::int as returns,
           coalesce(dp.amount, 0)::float8 as disputed, coalesce(dp.n, 0)::int as disputes,
           coalesce(l.n, 0)::int as links
    from gifts g
    left join refunded rf on rf.donor = g.donor
    left join returned rt on rt.donor = g.donor
    left join disputed dp on dp.donor = g.donor
    left join links l on l.donor = g.donor`;
}

export type TrendBucketTotals = { bucket: number; total: number; count: number; refunded: number; returned: number; donors: number; shared: string[] | null };

/** Succeeded gifts per period [start, end). `shared` lists the given donor ids that also gave in the period. */
export function loadTrendBucketTotals(scope: TransferScope, buckets: { start: Date; end: Date; otherDonorIds: string[] }[]): Promise<TrendBucketTotals[]> {
  const { churchId } = scope;
  if (buckets.length === 0) return Promise.resolve([]);
  const periods = Prisma.join(buckets.map((b, i) => Prisma.sql`(${i}::int, ${utc(b.start)}, ${utc(b.end)}, ${b.otherDonorIds}::text[])`));
  return prisma.$queryRaw<TrendBucketTotals[]>`
    with periods(bucket, starts, ends, others) as (values ${periods}),
    t as materialized (${transfers(scope)}),
    g as materialized (
      select p.bucket, t.tid, t.donor, t.amount, p.others
      from t join periods p on t.at >= p.starts and t.at < p.ends
      where t.raw_state = 'SUCCEEDED'
    ),
    gifts as (
      select bucket, sum(amount)::float8 as total, count(*)::int as count, count(distinct donor)::int as donors,
             array_agg(distinct donor) filter (where donor = any(others)) as shared
      from g group by bucket
    ),
    refunded as (
      select g.bucket, coalesce(sum(r."amountCents"), 0)::float8 as amount
      from g join "FinixRefundOrReversal" r on r."finixOriginalTransferId" = g.tid and r."churchId" = ${churchId} and r."state" = 'SUCCEEDED'
      group by g.bucket
    ),
    returned as (
      select g.bucket, coalesce(sum(r."amountCents"), 0)::float8 as amount
      from g join "BankReturn" r on r."originalTransferId" = g.tid and r."churchId" = ${churchId}
      group by g.bucket
    )
    select gifts.bucket, gifts.total, gifts.count, gifts.donors, gifts.shared,
           coalesce(rf.amount, 0)::float8 as refunded, coalesce(rt.amount, 0)::float8 as returned
    from gifts
    left join refunded rf on rf.bucket = gifts.bucket
    left join returned rt on rt.bucket = gifts.bucket`;
}

export type InstrumentGiftTotals = { instrument: string; createdVia: string | null; amount: number; count: number };

/** Succeeded gifts added up per payment instrument (and how the transfer was made). */
export function loadGiftTotalsByInstrument(churchId: string, instrumentIds: string[], dateFilter?: DateRangeFilter, attributedUserId?: string): Promise<InstrumentGiftTotals[]> {
  return prisma.$queryRaw<InstrumentGiftTotals[]>`
    select t."finixPaymentInstrumentId" as instrument, t."createdVia" as "createdVia",
           coalesce(sum(t."amountCents"), 0)::float8 as amount, count(*)::int as count
    from "FinixTransfer" t
    where t."churchId" = ${churchId} and t."state" = 'SUCCEEDED' and t."finixPaymentInstrumentId" = any(${instrumentIds}::text[])
    ${notEventFeeSql(churchId)}
    ${creditedTo(churchId, attributedUserId)}
    ${dateFilter?.gte ? Prisma.sql`and t."createdAtFinix" >= ${utc(dateFilter.gte)}` : Prisma.empty}
    ${dateFilter?.lte ? Prisma.sql`and t."createdAtFinix" <= ${utc(dateFilter.lte)}` : Prisma.empty}
    group by 1, 2`;
}

export type GrowthBucketTotals = { bucket: number; active: number; fresh: number };

/** Per period [start, end): donors who gave in it (within the date range), and how many of them gave for the first time ever in it. */
export function loadGrowthBucketTotals(scope: TransferScope, buckets: { start: Date; end: Date }[]): Promise<GrowthBucketTotals[]> {
  const { dateFilter, ...allTime } = scope;
  if (buckets.length === 0) return Promise.resolve([]);
  const periods = Prisma.join(buckets.map((b, i) => Prisma.sql`(${i}::int, ${utc(b.start)}, ${utc(b.end)})`));
  const earliest = new Date(Math.min(...buckets.map((b) => b.start.getTime())));
  const latest = new Date(Math.max(...buckets.map((b) => b.end.getTime())));
  // The transfers are read twice on purpose: only those inside the periods need matching to a period.
  return prisma.$queryRaw<GrowthBucketTotals[]>`
    with periods(bucket, starts, ends) as (values ${periods}),
    t as not materialized (${transfers({ ...allTime, succeededOnly: true })}),
    recent as materialized (
      select donor, at from t
      where at >= ${utc(earliest)} and at < ${utc(latest)}
      ${dateFilter?.gte ? Prisma.sql`and at >= ${utc(dateFilter.gte)}` : Prisma.empty}
      ${dateFilter?.lte ? Prisma.sql`and at <= ${utc(dateFilter.lte)}` : Prisma.empty}
    ),
    active as materialized (
      select distinct p.bucket, p.starts, p.ends, r.donor from recent r join periods p on r.at >= p.starts and r.at < p.ends
    ),
    firsts as materialized (select donor, min(at) as first from t group by donor)
    select a.bucket, count(*)::int as active, (count(*) filter (where f.first >= a.starts and f.first < a.ends))::int as fresh
    from active a join firsts f on f.donor = a.donor
    group by a.bucket`;
}

export type DonorRiskTotals = { donor: string; recentSuccess: boolean; failures: number; recentReturn: boolean; openDispute: boolean };

/** The transfer-based status signals per donor; donors with none of them are left out. */
export function loadDonorRiskTotals(churchId: string, donorIds: string[], activityCutoff: Date, failureCutoff: Date, attributedUserId?: string): Promise<DonorRiskTotals[]> {
  return prisma.$queryRaw<DonorRiskTotals[]>`
    with t as materialized (${transfers({ churchId, donorIds, attributedUserId })}),
    returned as (
      select distinct t.donor from t join "BankReturn" r on r."originalTransferId" = t.tid and r."churchId" = ${churchId} and r."createdAtFinix" >= ${utc(activityCutoff)}
    ),
    disputed as (
      select distinct t.donor from t join "FinixDispute" d on d."finixTransferId" = t.tid and d."churchId" = ${churchId} and d."resolvedAt" is null
    ),
    gifts as (
      select donor,
             coalesce(bool_or(state = 'SUCCEEDED' and at >= ${utc(activityCutoff)}), false) as "recentSuccess",
             (count(*) filter (where state = 'FAILED' and at >= ${utc(failureCutoff)}))::int as failures
      from t group by donor
    )
    select g.donor, g."recentSuccess", g.failures, (r.donor is not null) as "recentReturn", (d.donor is not null) as "openDispute"
    from gifts g left join returned r on r.donor = g.donor left join disputed d on d.donor = g.donor
    where g."recentSuccess" or g.failures > 0 or r.donor is not null or d.donor is not null`;
}

/** Which giving links each donor has given through. */
export function loadDonorGivingLinks(churchId: string, donorIds: string[], attributedUserId?: string): Promise<{ donor: string; link: string }[]> {
  return prisma.$queryRaw<{ donor: string; link: string }[]>`
    with t as materialized (${transfers({ churchId, donorIds, attributedUserId })})
    select distinct t.donor, p."givingLinkId" as link
    from t join "Payment" p on p."finixTransferId" = t.tid and p."churchId" = ${churchId} and p."givingLinkId" is not null`;
}

export type TopDonorTotals = { donor: string; total: number; count: number; last: Date | null; refunded: number; returned: number; grandTotal: number };

/**
 * Succeeded gifts per donor, for a top list: only the donors that can reach it come back (everyone tied with the last
 * place, and `alwaysInclude`, whose other gifts are added by the caller). `grandTotal` is the metric over all donors.
 */
export function loadTopDonorTotals(scope: TransferScope, metric: "gross" | "net" | "count", limit: number, alwaysInclude: string[]): Promise<TopDonorTotals[]> {
  const { churchId } = scope;
  const value = metric === "gross" ? Prisma.sql`total` : metric === "count" ? Prisma.sql`count` : Prisma.sql`total - refunded - returned`;
  return prisma.$queryRaw<TopDonorTotals[]>`
    with t as materialized (${transfers({ ...scope, succeededOnly: true })}),
    refunded as (
      select r."finixOriginalTransferId" as tid, sum(r."amountCents") as amount from "FinixRefundOrReversal" r
      where r."churchId" = ${churchId} and r."state" = 'SUCCEEDED' group by 1
    ),
    returned as (
      select r."originalTransferId" as tid, sum(r."amountCents") as amount from "BankReturn" r where r."churchId" = ${churchId} group by 1
    ),
    d as (
      select t.donor, sum(t.amount)::float8 as total, count(*)::int as count, max(t.at) as last,
             coalesce(sum(rf.amount), 0)::float8 as refunded, coalesce(sum(rt.amount), 0)::float8 as returned
      from t left join refunded rf on rf.tid = t.tid left join returned rt on rt.tid = t.tid
      group by t.donor
    ),
    ranked as (
      select d.*, rank() over (order by ${value} desc, last desc nulls last) as place, (sum(${value}) over ())::float8 as "grandTotal" from d
    )
    select donor, total, count, last, refunded, returned, "grandTotal" from ranked
    where place <= ${limit} or donor = any(${alwaysInclude}::text[])`;
}

export type InstrumentTypeTotals = { instrumentType: string | null; paymentMethodType: string | null; cardBrand: string | null; bankLast4: string | null; amount: number; count: number };

/** Succeeded gifts added up by the kind of payment instrument used. */
export function loadGiftTotalsByInstrumentType(churchId: string, instrumentIds: string[], attributedUserId?: string): Promise<InstrumentTypeTotals[]> {
  return prisma.$queryRaw<InstrumentTypeTotals[]>`
    select i."instrumentType", i."paymentMethodType", i."cardBrand",
           case when coalesce(i."bankLast4", '') <> '' then 'yes' end as "bankLast4",
           coalesce(sum(t."amountCents"), 0)::float8 as amount, count(*)::int as count
    from "FinixTransfer" t
    left join "FinixPaymentInstrumentSnapshot" i on i."finixPaymentInstrumentId" = t."finixPaymentInstrumentId" and i."churchId" = ${churchId}
    where t."churchId" = ${churchId} and t."state" = 'SUCCEEDED' and t."finixPaymentInstrumentId" = any(${instrumentIds}::text[])
    ${notEventFeeSql(churchId)}
    ${creditedTo(churchId, attributedUserId)}
    group by 1, 2, 3, 4`;
}

/** Sum and number of succeeded transfers in the scope. */
export async function loadSucceededSum(scope: TransferScope): Promise<{ amount: number; count: number }> {
  const [row] = await prisma.$queryRaw<{ amount: number; count: number }[]>`
    with t as (${transfers({ ...scope, succeededOnly: true })})
    select coalesce(sum(amount), 0)::float8 as amount, count(*)::int as count from t`;
  return row;
}
