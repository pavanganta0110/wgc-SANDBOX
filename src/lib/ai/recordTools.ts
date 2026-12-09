/**
 * Lookups over the organization's records. Each one applies the same permission
 * and row limits as the screen it mirrors, takes the organization from the
 * session only, and returns names, amounts, dates and statuses: no email,
 * phone, address, card or bank details.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { hasPermissionAsViewed } from "@/lib/auth/pageAccess";
import { buildFinixTransferScope, buildPaymentScope, resolveInvoiceOwnerId, resolveScopedUserId } from "@/lib/auth/scopes";
import { resolveViewAsAuth } from "@/lib/auth/viewAsAccess";
import { resolveViewScope } from "@/lib/auth/viewScope";
import type { PermissionKey } from "@/lib/auth/roles";
import { resolveDateRange } from "@/lib/dateRangePresets";
import { loadEventStats } from "@/lib/eventRegistration/eventStats";
import { getSettlementPermissions } from "@/lib/finix/settlementPermissions";
import { formatCents } from "@/lib/format";
import { loadInvoicesList, loadInvoiceSummaryCards } from "@/lib/invoices/invoicesList";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { loadPledgesList } from "@/lib/pledges/loadPledgesList";
import { prisma } from "@/lib/prisma";
import { loadSubscriptionCandidates, type SubscriptionRow } from "@/lib/subscriptions/subscriptionAggregates";
import { frequencyLabel } from "@/lib/subscriptions/subscriptionStatus";
import { ToolInputError } from "./actionTools";
import { safeName } from "./chatTools";
import { eventVisibilityWhere } from "@/lib/auth/ownRecords";

const SHOWN = 10;
const GROUPED_SHOWN = 20;
const GROUPING_CAP = 2000;
const NO_LINK = "No giving link";

const PERIODS = { today: "today", yesterday: "yesterday", last_7_days: "7d", last_30_days: "30d", this_month: "mtd", last_month: "prev_month", this_year: "ytd", all_time: "all" } as const;
const PAYMENT_STATES = { any: null, succeeded: "SUCCEEDED", failed: "FAILED", pending: "PENDING" } as const;
const RECURRING = ["all", "active", "failing", "canceled"] as const;
const UNPAID = ["SENT", "VIEWED", "PARTIALLY_PAID", "PAST_DUE"];

const choice = (options: readonly string[]) => ({ type: "string" as const, enum: [...options] });

export const RECORD_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "list_payments",
    description: "Payments for a period: how many, their total, the 10 newest with status, giving link and why any failed, and successful gifts grouped by donor and giving link (answers which giving link each donor gave through). Can be limited to a status or a donor name.",
    input_schema: {
      type: "object",
      properties: { period: choice(Object.keys(PERIODS)), status: choice(Object.keys(PAYMENT_STATES)), donor_name: { type: "string" } },
      required: ["period"],
    },
  },
  {
    name: "list_recurring",
    description: "Recurring gifts: counts, monthly value of active ones, and up to 10 with amount, frequency, next charge date and last failure. 'failing' means needing attention.",
    input_schema: { type: "object", properties: { status: choice(RECURRING), donor_name: { type: "string" } }, required: ["status"] },
  },
  {
    name: "list_deposits",
    description: "The 5 newest bank deposits with amount, status and arrival date.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_events",
    description: "Events with date, status, registrations, attendees, check-ins and revenue. Optionally by name.",
    input_schema: { type: "object", properties: { name: { type: "string" } } },
  },
  {
    name: "list_pledges",
    description: "Pledges: totals pledged and received, and up to 10 that still owe money, largest balance first. Optionally by donor name.",
    input_schema: { type: "object", properties: { donor_name: { type: "string" } } },
  },
  {
    name: "list_invoices",
    description: "Invoices: amounts outstanding and past due, and up to 10 unpaid ones, earliest due first.",
    input_schema: { type: "object", properties: {} },
  },
];

const SCREEN_FOR: Record<string, string> = {
  list_payments: "/merchant/transactions/payments",
  list_recurring: "/merchant/recurring-donors",
  list_deposits: "/merchant/deposits",
  list_events: "/merchant/events",
  list_pledges: "/merchant/pledges",
  list_invoices: "/merchant/invoices",
};

export const isRecordTool = (name: string) => Object.hasOwn(SCREEN_FOR, name);

export const NO_ACCESS = "This user's role cannot see that. Tell them to ask an owner or admin.";

export async function need(auth: MerchantAuthContext, permission: PermissionKey) {
  if (!(await hasPermissionAsViewed(auth, permission))) throw new ToolInputError(NO_ACCESS);
}

export const search = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 100) : "");
export const matches = (name: string, query: string) => name.toLowerCase().includes(query.toLowerCase());
export const sum = <T>(rows: T[], of: (row: T) => number) => rows.reduce((total, row) => total + of(row), 0);

function option<T extends string>(value: unknown, allowed: readonly T[], fallback?: T): T {
  if (value === undefined && fallback) return fallback;
  if (allowed.includes(value as T)) return value as T;
  throw new ToolInputError(`Use one of: ${allowed.join(", ")}.`);
}

export async function runRecordTool(auth: MerchantAuthContext, name: string, input: unknown, embeddedMenu: string[] | null = null): Promise<unknown> {
  if (!isRecordTool(name)) throw new ToolInputError(`Unknown tool ${name}`);
  // Inside a partner's frame, what the partner hides stays hidden here too.
  if (embeddedMenu && !embeddedMenu.includes(SCREEN_FOR[name])) throw new ToolInputError("That area isn't available to this user.");

  const args = (input ?? {}) as Record<string, unknown>;
  const timeZone = await getOrgTimeZone(auth.churchId);
  const day = (d: Date | null | undefined) => (d ? new Intl.DateTimeFormat("en-CA", { timeZone }).format(d) : null);

  if (name === "list_payments") return listPayments(auth, args, timeZone, day);

  if (name === "list_recurring") {
    const status = option(args.status, RECURRING, "all");
    const donor = search(args.donor_name);
    const scoped = resolveScopedUserId(auth, await resolveViewScope(auth)) ?? undefined;
    const all = (await loadSubscriptionCandidates(auth.churchId, { attributedUserId: scoped })).filter((s) => !donor || matches(s.donorName, donor));
    const failing = (s: SubscriptionRow) => s.displayStatus === "PAST_DUE" || s.displayStatus === "FAILED" || s.requiresAttention;
    const active = all.filter((s) => s.displayStatus === "ACTIVE");
    const chosen =
      status === "active" ? active : status === "failing" ? all.filter(failing) : status === "canceled" ? all.filter((s) => s.displayStatus === "CANCELED") : all;
    return {
      active: active.length,
      monthlyValueOfActive: formatCents(sum(active, (s) => s.monthlyValueCents)),
      needingAttention: all.filter(failing).length,
      matching: chosen.length,
      gifts: chosen.slice(0, SHOWN).map((s) => ({
        donor: safeName(s.donorName),
        amount: formatCents(s.amountCents),
        frequency: frequencyLabel(s.billingInterval),
        status: s.displayStatus,
        nextCharge: day(s.nextBillingDate),
        lastFailure: s.lastFailure ? { date: day(s.lastFailure.date), reason: s.lastFailure.message } : null,
        canceled: day(s.canceledAt),
      })),
    };
  }

  if (name === "list_deposits") {
    // Bank payouts are organization-level, the same rule as the Deposits screen, including "view as".
    const viewed = await resolveViewAsAuth(auth);
    if (!getSettlementPermissions(auth.role).canView || !getSettlementPermissions(viewed.role).canView) throw new ToolInputError(NO_ACCESS);
    const rows = await prisma.finixFundingTransferAttempt.findMany({ where: { churchId: auth.churchId }, orderBy: { createdAtFinix: "desc" }, take: 5 });
    return {
      deposits: rows.map((d) => ({
        created: day(d.createdAtFinix),
        amount: formatCents(d.netAmountCents ?? d.amountCents ?? 0),
        status: d.state,
        expectedArrival: day(d.estimatedArrivalDate),
        arrived: day(d.arrivedAt),
        failureReason: d.failureMessage,
      })),
    };
  }

  if (name === "list_events") {
    await need(auth, "canViewEvents");
    const query = search(args.name);
    const events = await prisma.event.findMany({
      where: { churchId: auth.churchId, archivedAt: null, ...(await eventVisibilityWhere(auth)), ...(query ? { name: { contains: query, mode: "insensitive" as const } } : {}) },
      orderBy: { startsAt: "desc" },
      take: SHOWN,
      select: { id: true, name: true, status: true, startsAt: true },
    });
    const stats = await loadEventStats(auth.churchId, events.map((e) => e.id));
    return {
      events: events.map((e) => {
        const s = stats.get(e.id);
        return {
          name: e.name,
          date: day(e.startsAt),
          status: e.status,
          registrations: s?.registrations ?? 0,
          attendees: s?.attendees ?? 0,
          checkedIn: s?.checkedIn ?? 0,
          revenue: formatCents(s?.revenueCents ?? 0),
          cashAtDoor: formatCents(s?.doorCashCents ?? 0),
        };
      }),
    };
  }

  if (name === "list_pledges") {
    await need(auth, "canViewPledges");
    const donor = search(args.donor_name);
    const scoped = resolveScopedUserId(auth, await resolveViewScope(auth)) ?? undefined;
    const loaded = await loadPledgesList(auth.churchId, { attributedUserId: scoped });
    const rows = loaded.filter((p) => p.status !== "CANCELED" && (!donor || matches(p.donorName, donor)));
    const balance = (p: (typeof rows)[number]) => Math.max(0, p.pledgeAmountCents - p.fulfilledAmountCents);
    const owing = rows.filter((p) => p.status !== "FULFILLED" && balance(p) > 0).sort((a, b) => balance(b) - balance(a));
    return {
      pledges: rows.length,
      partial: loaded.length >= 2000,
      pledged: formatCents(sum(rows, (p) => p.pledgeAmountCents)),
      received: formatCents(sum(rows, (p) => p.fulfilledAmountCents)),
      stillOwing: owing.length,
      largestBalances: owing.slice(0, SHOWN).map((p) => ({
        donor: p.isAnonymous ? "Anonymous" : safeName(p.donorName),
        campaign: p.campaignName,
        pledged: formatCents(p.pledgeAmountCents),
        owing: formatCents(balance(p)),
        due: day(p.dueDate),
      })),
    };
  }

  await need(auth, "canViewInvoices");
  const owner = resolveInvoiceOwnerId(auth, await resolveViewScope(auth)) ?? undefined;
  const [summary, lists] = await Promise.all([
    loadInvoiceSummaryCards(auth.churchId, owner),
    Promise.all(UNPAID.map((status) => loadInvoicesList(auth.churchId, { status, scopedToUserId: owner }, { key: "dueDate", dir: "asc" }, 1, SHOWN))),
  ]);
  const unpaid = lists.flatMap((l) => l.rows).sort((a, b) => (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity));
  return {
    unpaid: sum(lists, (l) => l.totalCount),
    outstanding: formatCents(summary.outstandingCents),
    pastDue: formatCents(summary.pastDueCents),
    drafts: summary.draftCount,
    invoices: unpaid.slice(0, SHOWN).map((i) => ({
      number: i.invoiceNumber,
      client: safeName(i.clientDisplayName),
      balance: formatCents(i.balanceCents),
      status: i.status,
      due: day(i.dueDate),
    })),
  };
}

async function listPayments(auth: MerchantAuthContext, args: Record<string, unknown>, timeZone: string, day: (d: Date | null | undefined) => string | null) {
  const period = option(args.period, Object.keys(PERIODS) as (keyof typeof PERIODS)[]);
  const status = option(args.status, Object.keys(PAYMENT_STATES) as (keyof typeof PAYMENT_STATES)[], "any");
  const donor = search(args.donor_name);
  const viewScope = await resolveViewScope(auth);
  const { from, to } = resolveDateRange(PERIODS[period], undefined, undefined, timeZone);
  const state = PAYMENT_STATES[status];

  let donorTransfers: string[] | null = null;
  let donorInstruments: string[] = [];
  if (donor) {
    const donors = await prisma.donor.findMany({ where: { churchId: auth.churchId, name: { contains: donor, mode: "insensitive" } }, select: { id: true }, take: 25 });
    const theirs = await prisma.payment.findMany({
      where: { ...buildPaymentScope(auth, viewScope), donorId: { in: donors.map((d) => d.id) }, finixTransferId: { not: null } },
      select: { finixTransferId: true },
      orderBy: { createdAt: "desc" },
      take: 1000,
    });
    donorTransfers = theirs.map((p) => p.finixTransferId!);
    donorInstruments = (
      await prisma.finixPaymentInstrumentSnapshot.findMany({ where: { donorId: { in: donors.map((d) => d.id) } }, select: { finixPaymentInstrumentId: true }, take: 200 })
    ).map((i) => i.finixPaymentInstrumentId);
  }

  // AND keeps the role scope intact whatever the filters add.
  const where = {
    AND: [
      await buildFinixTransferScope(auth, viewScope),
      ...(from ? [{ createdAtFinix: { gte: from, ...(to ? { lte: to } : {}) } }] : []),
      ...(state ? [{ state: { equals: state, mode: "insensitive" as const } }] : []),
      ...(donorTransfers ? [{ OR: [{ finixTransferId: { in: donorTransfers } }, { finixPaymentInstrumentId: { in: donorInstruments } }] }] : []),
    ],
  };
  const [totals, rows] = await Promise.all([
    prisma.finixTransfer.aggregate({ where, _count: { _all: true }, _sum: { amountCents: true } }),
    prisma.finixTransfer.findMany({
      where,
      orderBy: { createdAtFinix: "desc" },
      take: SHOWN,
      select: { finixTransferId: true, finixPaymentInstrumentId: true, amountCents: true, state: true, failureMessage: true, failureCode: true, createdAtFinix: true },
    }),
  ]);

  // For the grouping: every successful payment matching the same filters and role scope, newest first.
  const succeeded = await prisma.finixTransfer.findMany({
    where: { AND: [where, { state: { equals: "SUCCEEDED", mode: "insensitive" as const } }] },
    orderBy: { createdAtFinix: "desc" },
    take: GROUPING_CAP,
    select: { finixTransferId: true, finixPaymentInstrumentId: true, amountCents: true },
  });
  const payments = await prisma.payment.findMany({
    where: { churchId: auth.churchId, finixTransferId: { in: [...new Set([...rows, ...succeeded].map((r) => r.finixTransferId))] } },
    select: { finixTransferId: true, donorId: true, fundName: true, isAnonymous: true, paymentMethodType: true, givingLinkId: true },
  });
  const linkIds = [...new Set(payments.map((p) => p.givingLinkId).filter((id): id is string => Boolean(id)))];
  const links = new Map(
    (linkIds.length ? await prisma.givingLink.findMany({ where: { churchId: auth.churchId, id: { in: linkIds } }, select: { id: true, publicTitle: true } }) : []).map((l) => [l.id, l.publicTitle]),
  );
  // Like the Payments screen, a charge with no donor of its own (some recurring ones) is named from its card or bank account.
  const instrumentIds = [...new Set([...rows, ...succeeded].map((r) => r.finixPaymentInstrumentId).filter((id): id is string => Boolean(id)))];
  const instrumentDonor = new Map(
    (instrumentIds.length
      ? await prisma.finixPaymentInstrumentSnapshot.findMany({ where: { finixPaymentInstrumentId: { in: instrumentIds } }, select: { finixPaymentInstrumentId: true, donorId: true } })
      : []
    ).map((i) => [i.finixPaymentInstrumentId, i.donorId]),
  );
  const donorIds = [...payments.map((p) => p.donorId), ...instrumentDonor.values()].filter((id): id is string => Boolean(id));
  const names = new Map(
    (await prisma.donor.findMany({ where: { churchId: auth.churchId, id: { in: donorIds } }, select: { id: true, name: true } })).map((d) => [d.id, d.name]),
  );

  const byTransfer = new Map(payments.map((p) => [p.finixTransferId, p]));
  const donorOf = (t: { finixTransferId: string; finixPaymentInstrumentId: string | null }) =>
    byTransfer.get(t.finixTransferId)?.donorId ?? (t.finixPaymentInstrumentId ? instrumentDonor.get(t.finixPaymentInstrumentId) : null) ?? null;
  const donorName = (t: { finixTransferId: string; finixPaymentInstrumentId: string | null }) => {
    const id = donorOf(t);
    return byTransfer.get(t.finixTransferId)?.isAnonymous ? "Anonymous" : safeName((id && names.get(id)) || null);
  };
  const linkName = (p: (typeof payments)[number] | undefined) => (p?.givingLinkId ? safeName(links.get(p.givingLinkId) ?? null) : NO_LINK);

  const groups = new Map<string, { donor: string; givingLink: string; gifts: number; cents: number }>();
  for (const t of succeeded) {
    const p = byTransfer.get(t.finixTransferId);
    // Grouped by the donor record, so two donors who share a name stay apart.
    const key = `${p?.isAnonymous ? "anonymous" : donorOf(t) ?? "unknown"}|${p?.givingLinkId ?? ""}`;
    const group = groups.get(key) ?? { donor: donorName(t), givingLink: linkName(p), gifts: 0, cents: 0 };
    group.gifts++;
    group.cents += t.amountCents ?? 0;
    groups.set(key, group);
  }

  return {
    period,
    status,
    count: totals._count._all,
    totalAmount: formatCents(totals._sum.amountCents ?? 0),
    newest: rows.map((r) => {
      const p = byTransfer.get(r.finixTransferId);
      return {
        date: day(r.createdAtFinix),
        amount: formatCents(r.amountCents ?? 0),
        status: r.state,
        donor: donorName(r),
        givingLink: linkName(p),
        fund: p?.fundName ?? null,
        method: p?.paymentMethodType === "BANK_ACCOUNT" ? "bank" : p ? "card" : null,
        failureReason: r.failureMessage ?? r.failureCode,
      };
    }),
    successfulByDonorAndGivingLink: [...groups.values()]
      .sort((a, b) => b.cents - a.cents)
      .slice(0, GROUPED_SHOWN)
      .map(({ cents, ...g }) => ({ ...g, amount: formatCents(cents) })),
    donorAndLinkCombinations: groups.size,
    ...(succeeded.length === GROUPING_CAP ? { groupingNote: `Grouping covers only the newest ${GROUPING_CAP} successful payments.` } : {}),
  };
}
