/**
 * Lookups for the remaining areas. Same rules as recordTools.ts: the permission
 * and row limits of the matching screen, the organization from the session only,
 * and no email, phone, address, card or bank details in a result.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { campaignVisibilityWhere } from "@/lib/campaigns/campaignAccess";
import { getCampaignsRaisedCentsBatch } from "@/lib/campaigns/campaignTotals";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { allowedAsViewed, hasPermissionAsViewed } from "@/lib/auth/pageAccess";
import { buildGivingLinkListScope, buildMerchandiseOrderScope, buildRefundScope, resolveScopedUserId } from "@/lib/auth/scopes";
import { resolveViewAsAuth } from "@/lib/auth/viewAsAccess";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { resolveDateRange } from "@/lib/dateRangePresets";
import { getDisputePermissions } from "@/lib/finix/disputePermissions";
import { loadDisputesList } from "@/lib/finix/disputesList";
import { getSettlementPermissions } from "@/lib/finix/settlementPermissions";
import { formatCents } from "@/lib/format";
import { loadFundTotals } from "@/lib/giving/fundTotals";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { prisma } from "@/lib/prisma";
import { resolveScopedTransferIds } from "@/lib/reports/insightsData";
import { getSettingsPermissions } from "@/lib/settings/settingsPermissions";
import { canViewStudents } from "@/lib/students/access";
import { loadKnownTerms, loadTermLedger } from "@/lib/students/ledger";
import { ToolInputError } from "./actionTools";
import { safeName } from "./chatTools";
import { NO_ACCESS, matches, need, search, sum } from "./recordTools";
import { auctionVisibilityWhere } from "@/lib/auth/ownRecords";

const SHOWN = 10;
const money = (cents: number | null | undefined) => formatCents(cents ?? 0);

interface Context {
  auth: MerchantAuthContext;
  args: Record<string, unknown>;
  timeZone: string;
  day: (d: Date | null | undefined) => string | null;
}

interface Lookup {
  screen: string;
  description: string;
  properties?: Record<string, unknown>;
  run: (context: Context) => Promise<unknown>;
}

const nameFilter = { name: { type: "string" } };

/** Bank payouts and returns are organization-level, including under "view as". */
async function needPayoutAccess(auth: MerchantAuthContext) {
  const viewed = await resolveViewAsAuth(auth);
  if (!getSettlementPermissions(auth.role).canView || !getSettlementPermissions(viewed.role).canView) throw new ToolInputError(NO_ACCESS);
}

const isOrgLevel = (auth: MerchantAuthContext) => auth.role === "owner" || auth.role === "admin";

async function donorNames(churchId: string, ids: (string | null | undefined)[]) {
  const wanted = ids.filter((id): id is string => Boolean(id));
  if (!wanted.length) return new Map<string, string | null>();
  const donors = await prisma.donor.findMany({ where: { churchId, id: { in: wanted } }, select: { id: true, name: true } });
  return new Map(donors.map((d) => [d.id, d.name]));
}

const LOOKUPS: Record<string, Lookup> = {
  list_refunds: {
    screen: "/merchant/transactions/refunds",
    description: "Refunds: count, total and the 10 newest with status.",
    run: async ({ auth, day }) => {
      const where = await buildRefundScope(auth, await resolveViewScope(auth));
      const [totals, rows] = await Promise.all([
        prisma.finixRefundOrReversal.aggregate({ where, _count: { _all: true }, _sum: { amountCents: true } }),
        prisma.finixRefundOrReversal.findMany({ where, orderBy: { createdAtFinix: "desc" }, take: SHOWN }),
      ]);
      const payments = await prisma.payment.findMany({
        where: { churchId: auth.churchId, finixTransferId: { in: rows.map((r) => r.finixOriginalTransferId).filter((id): id is string => Boolean(id)) } },
        select: { finixTransferId: true, donorId: true },
      });
      const names = await donorNames(auth.churchId, payments.map((p) => p.donorId));
      return {
        count: totals._count._all,
        total: money(totals._sum.amountCents),
        newest: rows.map((r) => {
          const donorId = payments.find((p) => p.finixTransferId === r.finixOriginalTransferId)?.donorId;
          return { date: day(r.createdAtFinix), amount: money(r.amountCents), status: r.state, donor: safeName((donorId && names.get(donorId)) || null), failureReason: r.failureMessage };
        }),
      };
    },
  },
  list_disputes: {
    screen: "/merchant/disputes",
    description: "Disputes (chargebacks): count and the 10 newest with amount, reason, status and evidence due date.",
    run: async ({ auth, day }) => {
      if (!getDisputePermissions(auth.impersonation ? "owner" : auth.rawRole).canView) throw new ToolInputError(NO_ACCESS);
      const scoped = resolveScopedUserId(auth, await resolveViewScope(auth)) ?? undefined;
      const rows = await loadDisputesList(auth.churchId, undefined, await resolveScopedTransferIds(auth.churchId, scoped));
      return {
        count: rows.length,
        newest: rows.slice(0, SHOWN).map(({ dispute, donor }) => ({
          date: day(dispute.createdAtFinix),
          amount: money(dispute.amountCents),
          reason: dispute.reason,
          status: dispute.state,
          evidenceDue: day(dispute.evidenceDueAt),
          donor: safeName(donor?.name ?? null),
        })),
      };
    },
  },
  list_bank_returns: {
    screen: "/merchant/transactions/bank-returns",
    description: "Returned bank (ACH) payments: count, total and the 10 newest with the reason.",
    run: async ({ auth, day }) => {
      await needPayoutAccess(auth);
      const where = { churchId: auth.churchId };
      const [totals, rows] = await Promise.all([
        prisma.bankReturn.aggregate({ where, _count: { _all: true }, _sum: { amountCents: true } }),
        prisma.bankReturn.findMany({ where, orderBy: { createdAtFinix: "desc" }, take: SHOWN }),
      ]);
      return {
        count: totals._count._all,
        total: money(totals._sum.amountCents),
        newest: rows.map((r) => ({ date: day(r.createdAtFinix), amount: money(r.amountCents), reason: r.reasonDescription ?? r.reasonCode, status: r.state })),
      };
    },
  },
  list_settlements: {
    screen: "/merchant/settlements",
    description: "The 5 newest settlements with gross, fees, refunds and net.",
    run: async ({ auth, day }) => {
      await needPayoutAccess(auth);
      const rows = await prisma.finixSettlement.findMany({ where: { churchId: auth.churchId }, orderBy: { createdAtFinix: "desc" }, take: 5 });
      return {
        settlements: rows.map((s) => ({
          date: day(s.createdAtFinix),
          gross: money(s.totalAmountCents),
          fees: money(s.feeAmountCents),
          refunds: money(s.refundAmountCents),
          bankReturns: money(s.returnAmountCents),
          net: money(s.netAmountCents),
          status: s.processorState ?? s.state,
        })),
      };
    },
  },
  giving_link_results: {
    screen: "/merchant/giving-links",
    description: "Giving links with status and money collected (after refunds and returns), highest first. Optionally by name.",
    properties: nameFilter,
    run: async ({ auth, args }) => {
      const query = search(args.name);
      const links = await prisma.givingLink.findMany({
        where: { ...buildGivingLinkListScope(auth, await resolveViewScope(auth)), status: { not: "ARCHIVED" } },
        select: { publicTitle: true, status: true, totalCollectedCents: true, refundedCents: true, returnedCents: true },
        take: 500,
      });
      const net = (l: (typeof links)[number]) => l.totalCollectedCents - l.refundedCents - l.returnedCents;
      const chosen = links.filter((l) => !query || matches(l.publicTitle, query)).sort((a, b) => net(b) - net(a));
      return { links: chosen.length, top: chosen.slice(0, SHOWN).map((l) => ({ name: l.publicTitle, status: l.status, collected: money(net(l)) })) };
    },
  },
  fund_totals: {
    screen: "/merchant/funds",
    description: "Money given to each fund, online and offline, for this year or all time.",
    properties: { period: { type: "string", enum: ["this_year", "all_time"] } },
    run: async ({ auth, args, timeZone }) => {
      await need(auth, "canViewDonors");
      const scoped = resolveScopedUserId(auth, await resolveViewScope(auth)) ?? undefined;
      const allTime = args.period === "all_time";
      const { from } = resolveDateRange(allTime ? "all" : "ytd", undefined, undefined, timeZone);
      const rows = await loadFundTotals({ churchId: auth.churchId, range: from ? { gte: from } : undefined, scopedUserId: scoped });
      return {
        period: allTime ? "all_time" : "this_year",
        funds: [...rows]
          .sort((a, b) => b.onlineCents + b.offlineCents - (a.onlineCents + a.offlineCents))
          .slice(0, 25)
          .map((f) => ({ fund: f.name, online: money(f.onlineCents), offline: money(f.offlineCents), total: money(f.onlineCents + f.offlineCents) })),
      };
    },
  },
  list_fundraising_campaigns: {
    screen: "/merchant/campaigns",
    description: "Fundraising campaigns with status, goal, amount raised and end date.",
    run: async ({ auth, day }) => {
      await need(auth, "canViewFundraisingCampaigns");
      const campaigns = await prisma.fundraisingCampaign.findMany({
        where: { churchId: auth.churchId, archivedAt: null, ...(await campaignVisibilityWhere(auth)) },
        orderBy: { createdAt: "desc" },
        take: SHOWN,
        select: { id: true, name: true, status: true, goalAmountCents: true, endDate: true },
      });
      const raised = await getCampaignsRaisedCentsBatch(auth.churchId, campaigns.map((c) => c.id));
      return {
        campaigns: campaigns.map((c) => ({
          name: c.name,
          status: c.status,
          goal: c.goalAmountCents ? money(c.goalAmountCents) : null,
          raised: money(raised.get(c.id)),
          ends: day(c.endDate),
        })),
      };
    },
  },
  list_auctions: {
    screen: "/merchant/auctions",
    description: "Auctions with status, dates, number of items, bids and current or winning bid total.",
    run: async ({ auth, day }) => {
      await need(auth, "canViewEvents");
      const auctions = await prisma.auction.findMany({ where: { churchId: auth.churchId, ...(await auctionVisibilityWhere(auth)) }, orderBy: { startsAt: "desc" }, take: SHOWN });
      const items = await prisma.auctionItem.findMany({
        where: { churchId: auth.churchId, auctionId: { in: auctions.map((a) => a.id) } },
        select: { auctionId: true, bidCount: true, currentBidCents: true, winningBidCents: true },
      });
      return {
        auctions: auctions.map((a) => {
          const own = items.filter((i) => i.auctionId === a.id);
          return {
            title: a.title,
            status: a.status,
            starts: day(a.startsAt),
            ends: day(a.endsAt),
            items: own.length,
            bids: sum(own, (i) => i.bidCount),
            bidTotal: money(sum(own, (i) => i.winningBidCents ?? i.currentBidCents ?? 0)),
          };
        }),
      };
    },
  },
  list_text_keywords: {
    screen: "/merchant/text-to-give",
    description: "Text-to-give keywords and whether each is active.",
    run: async ({ auth }) => {
      await need(auth, "canEditFundraisingCampaign");
      const rows = await prisma.textToGiveKeyword.findMany({ where: { churchId: auth.churchId }, select: { keyword: true, status: true }, take: 50 });
      return { keywords: rows };
    },
  },
  list_merchandise_orders: {
    screen: "/merchant/merchandise",
    description: "Merchandise orders: count and the 10 newest with total, payment and shipping status.",
    run: async ({ auth, day }) => {
      await need(auth, "canViewMerchandiseOrders");
      const where = await buildMerchandiseOrderScope(auth, await resolveViewScope(auth));
      const [count, rows] = await Promise.all([
        prisma.merchandiseOrder.count({ where }),
        prisma.merchandiseOrder.findMany({
          where,
          orderBy: { placedAt: "desc" },
          take: SHOWN,
          select: { wgcOrderNumber: true, placedAt: true, totalMerchandiseAmount: true, paymentStatus: true, fulfillmentStatus: true },
        }),
      ]);
      return {
        count,
        newest: rows.map((o) => ({ order: o.wgcOrderNumber, date: day(o.placedAt), total: money(o.totalMerchandiseAmount), payment: o.paymentStatus, shipping: o.fulfillmentStatus })),
      };
    },
  },
  email_campaign_results: {
    screen: "/merchant/giving-campaigns",
    description: "The 5 newest email or text campaigns with how many were sent, opened the link and gave.",
    run: async ({ auth, day }) => {
      if (!isOrgLevel(auth) || !isOrgLevel(await resolveViewAsAuth(auth))) throw new ToolInputError(NO_ACCESS);
      const campaigns = await prisma.givingCampaign.findMany({
        where: { churchId: auth.churchId },
        orderBy: { createdAt: "desc" },
        take: 5,
        select: { id: true, name: true, channel: true, status: true, sentAt: true },
      });
      const results = await Promise.all(
        campaigns.map(async (c) => {
          const of = (extra: object) => prisma.givingCampaignRecipient.count({ where: { churchId: auth.churchId, campaignId: c.id, ...extra } });
          const [recipients, sent, clicked, gave] = await Promise.all([of({}), of({ sentAt: { not: null } }), of({ clickedAt: { not: null } }), of({ paidAt: { not: null } })]);
          return { name: c.name, channel: c.channel, status: c.status, sentOn: day(c.sentAt), recipients, sent, clicked, gave };
        }),
      );
      return { campaigns: results };
    },
  },
  list_team: {
    screen: "/merchant/settings/team",
    description: "Team members with role, whether disabled and last sign-in.",
    run: async ({ auth, day }) => {
      const canView = await allowedAsViewed(auth, (a) => getSettingsPermissions(a.impersonation ? "owner" : a.rawRole).canView);
      if (!canView) throw new ToolInputError(NO_ACCESS);
      const users = await prisma.user.findMany({
        where: { churchId: auth.churchId },
        select: { name: true, role: true, disabledAt: true, lastLoginAt: true },
        take: 100,
      });
      return { members: users.map((u) => ({ name: safeName(u.name).replace("Unnamed donor", "No name set"), role: u.role, disabled: Boolean(u.disabledAt), lastSignIn: day(u.lastLoginAt) })) };
    },
  },
  billing_plan: {
    screen: "/merchant/subscription",
    description: "The organization's WGC plan: price, status and next charge date.",
    run: async ({ auth, day }) => {
      if (!(await hasPermissionAsViewed(auth, "canViewSubscription"))) throw new ToolInputError(NO_ACCESS);
      const church = await prisma.church.findUnique({ where: { id: auth.churchId }, select: { partnerId: true } });
      if (church?.partnerId) return { note: "This organization is billed through a partner and has no WGC plan." };
      const s = await prisma.wgcSubscription.findUnique({ where: { organizationId: auth.churchId } });
      if (!s) return { note: "No WGC subscription is on file." };
      return { plan: s.planCode, price: money(s.amountCents), every: s.billingInterval, status: s.status, trialEnds: day(s.trialEndsAt), nextCharge: day(s.nextChargeAt) };
    },
  },
  student_balances: {
    screen: "/merchant/students",
    description: "Student giving for the newest term: totals and up to 10 students still owing. Optionally by student name.",
    properties: nameFilter,
    run: async ({ auth, args }) => {
      if (!(await allowedAsViewed(auth, canViewStudents))) throw new ToolInputError(NO_ACCESS);
      const query = search(args.name);
      const [term = null] = await loadKnownTerms(auth.churchId);
      const rows = (await loadTermLedger({ churchId: auth.churchId, termLabel: term })).filter((s) => s.isActive && (!query || matches(s.name, query)));
      const owing = rows.filter((s) => (s.balanceCents ?? 0) > 0).sort((a, b) => (b.balanceCents ?? 0) - (a.balanceCents ?? 0));
      return {
        term,
        students: rows.length,
        credited: money(sum(rows, (s) => s.creditedCents)),
        pending: money(sum(rows, (s) => s.pendingCents)),
        stillOwing: owing.length,
        largestBalances: owing.slice(0, SHOWN).map((s) => ({ student: s.name, charge: money(s.chargeCents), credited: money(s.creditedCents), balance: money(s.balanceCents) })),
      };
    },
  },
};

export const AREA_TOOLS: Anthropic.Beta.BetaTool[] = Object.entries(LOOKUPS).map(([name, l]) => ({
  name,
  description: l.description,
  input_schema: { type: "object", properties: l.properties ?? {} },
}));

export const isAreaTool = (name: string) => Object.hasOwn(LOOKUPS, name);

export async function runAreaTool(auth: MerchantAuthContext, name: string, input: unknown, embeddedMenu: string[] | null = null): Promise<unknown> {
  if (!isAreaTool(name)) throw new ToolInputError(`Unknown tool ${name}`);
  const lookup = LOOKUPS[name];
  if (embeddedMenu && !embeddedMenu.includes(lookup.screen)) throw new ToolInputError("That area isn't available to this user.");
  const timeZone = await getOrgTimeZone(auth.churchId);
  const day = (d: Date | null | undefined) => (d ? new Intl.DateTimeFormat("en-CA", { timeZone }).format(d) : null);
  return lookup.run({ auth, args: (input ?? {}) as Record<string, unknown>, timeZone, day });
}
