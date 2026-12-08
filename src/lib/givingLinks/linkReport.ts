/**
 * Each giving link with its collected totals and the donors who gave through it: the same links and all-time
 * counters the Giving Links screen shows, and the successful payments this user is allowed to see.
 *
 * For a period there are no stored counters, so the totals are the successful gifts made in that period, less the
 * refunds and bank returns of those same gifts (the donor pages' net rule).
 */
import ExcelJS from "exceljs";
import { prisma } from "@/lib/prisma";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { buildFinixTransferScope, buildGivingLinkListScope } from "@/lib/auth/scopes";
import { buildCsvExport } from "@/lib/csvExport";
import { resolveGivingLinkStatus } from "./status";

export interface LinkDonor {
  name: string;
  email: string;
  gifts: number;
  cents: number;
  lastGiftAt: Date | null;
}

export interface LinkReportRow {
  name: string;
  title: string;
  status: string;
  gifts: number;
  collectedCents: number;
  refundedCents: number;
  returnedCents: number;
  netCents: number;
  donors: LinkDonor[];
}

/** `name` narrows the report to the links whose name or page title contains it; `period` to gifts made in it. */
export async function loadLinkReport(auth: MerchantAuthContext, { name, period }: { name?: string; period?: { gte: Date; lte?: Date } } = {}): Promise<LinkReportRow[]> {
  const viewScope = await resolveViewScope(auth);
  const links = await prisma.givingLink.findMany({
    where: {
      ...buildGivingLinkListScope(auth, viewScope),
      ...(name ? { AND: [{ OR: [{ internalName: { contains: name, mode: "insensitive" } }, { publicTitle: { contains: name, mode: "insensitive" } }] }] } : {}),
    },
  });

  const given = await loadLinkGifts(auth, viewScope, links.map((l) => l.id), period);

  return (
    links
      .map((l) => {
        const gifts = given.get(l.id);
        const figures = period
          ? { gifts: gifts?.gifts ?? 0, collectedCents: gifts?.collectedCents ?? 0, refundedCents: gifts?.refundedCents ?? 0, returnedCents: gifts?.returnedCents ?? 0 }
          : { gifts: l.successfulDonations, collectedCents: l.totalCollectedCents, refundedCents: l.refundedCents, returnedCents: l.returnedCents };
        return {
          name: l.internalName,
          title: l.publicTitle,
          status: resolveGivingLinkStatus(l),
          ...figures,
          netCents: figures.collectedCents - figures.refundedCents - figures.returnedCents,
          donors: gifts?.donors ?? [],
        };
      })
      // An archived link that took money stays in, so the totals don't lose it.
      .filter((r) => r.status !== "ARCHIVED" || r.gifts > 0 || r.collectedCents > 0)
      .sort((a, b) => b.netCents - a.netCents || a.name.localeCompare(b.name))
  );
}

/** Successful gifts for each link: its totals and its donors, largest first. */
async function loadLinkGifts(auth: MerchantAuthContext, viewScope: Awaited<ReturnType<typeof resolveViewScope>>, linkIds: string[], period?: { gte: Date; lte?: Date }) {
  const payments = await prisma.payment.findMany({
    where: { churchId: auth.churchId, givingLinkId: { in: linkIds }, finixTransferId: { not: null } },
    select: { finixTransferId: true, givingLinkId: true, donorId: true, isAnonymous: true },
  });
  const transfers = await prisma.finixTransfer.findMany({
    // AND keeps the role scope intact whatever the filters add.
    where: {
      AND: [
        await buildFinixTransferScope(auth, viewScope),
        { state: { equals: "SUCCEEDED", mode: "insensitive" as const } },
        { finixTransferId: { in: payments.map((p) => p.finixTransferId!) } },
        ...(period ? [{ createdAtFinix: period }] : []),
      ],
    },
    select: { finixTransferId: true, finixPaymentInstrumentId: true, amountCents: true, createdAtFinix: true },
  });
  const transferIds = transfers.map((t) => t.finixTransferId);
  const [refunds, returns] = period
    ? await Promise.all([
        prisma.finixRefundOrReversal.findMany({ where: { churchId: auth.churchId, state: "SUCCEEDED", finixOriginalTransferId: { in: transferIds } }, select: { finixOriginalTransferId: true, amountCents: true } }),
        prisma.bankReturn.findMany({ where: { churchId: auth.churchId, originalTransferId: { in: transferIds } }, select: { originalTransferId: true, amountCents: true } }),
      ])
    : [[], []];

  // Like the Payments screen, a charge with no donor of its own (some recurring ones) is named from its card or bank account.
  const instruments = await prisma.finixPaymentInstrumentSnapshot.findMany({
    where: { finixPaymentInstrumentId: { in: transfers.map((t) => t.finixPaymentInstrumentId).filter((id): id is string => Boolean(id)) } },
    select: { finixPaymentInstrumentId: true, donorId: true },
  });
  const instrumentDonor = new Map(instruments.map((i) => [i.finixPaymentInstrumentId, i.donorId]));
  const donorIds = [...payments.map((p) => p.donorId), ...instrumentDonor.values()].filter((id): id is string => Boolean(id));
  const people = new Map(
    (await prisma.donor.findMany({ where: { churchId: auth.churchId, id: { in: donorIds } }, select: { id: true, name: true, email: true } })).map((d) => [d.id, d]),
  );

  const byTransfer = new Map(payments.map((p) => [p.finixTransferId!, p]));
  const links = new Map<string, { gifts: number; collectedCents: number; refundedCents: number; returnedCents: number; donors: Map<string, LinkDonor> }>();
  for (const t of transfers) {
    const payment = byTransfer.get(t.finixTransferId);
    if (!payment?.givingLinkId) continue;
    const id = payment.donorId ?? (t.finixPaymentInstrumentId ? instrumentDonor.get(t.finixPaymentInstrumentId) : null) ?? null;
    const person = payment.isAnonymous || !id ? null : people.get(id);
    // One line per email address, so a donor saved twice is listed once. Without an email, per donor record.
    const email = person?.email?.trim().toLowerCase() ?? "";
    const key = payment.isAnonymous ? "anonymous" : email || (id ?? "unknown");

    const link = links.get(payment.givingLinkId) ?? { gifts: 0, collectedCents: 0, refundedCents: 0, returnedCents: 0, donors: new Map<string, LinkDonor>() };
    link.gifts++;
    link.collectedCents += t.amountCents ?? 0;
    for (const r of refunds) if (r.finixOriginalTransferId === t.finixTransferId) link.refundedCents += r.amountCents ?? 0;
    for (const r of returns) if (r.originalTransferId === t.finixTransferId) link.returnedCents += r.amountCents ?? 0;

    const donor = link.donors.get(key) ?? { name: "", email, gifts: 0, cents: 0, lastGiftAt: null };
    donor.gifts++;
    donor.cents += t.amountCents ?? 0;
    // The name on the newest gift wins when the records spell it differently.
    const newest = !donor.lastGiftAt || (t.createdAtFinix !== null && t.createdAtFinix > donor.lastGiftAt);
    if (newest) donor.lastGiftAt = t.createdAtFinix;
    if (newest || !donor.name) donor.name = payment.isAnonymous ? "Anonymous" : person?.name || "Unnamed donor";
    link.donors.set(key, donor);
    links.set(payment.givingLinkId, link);
  }
  return new Map([...links].map(([linkId, link]) => [linkId, { ...link, donors: [...link.donors.values()].sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name)) }]));
}

export function linkReportTotals(rows: LinkReportRow[]) {
  const sum = (key: "gifts" | "collectedCents" | "refundedCents" | "returnedCents" | "netCents") => rows.reduce((total, r) => total + r[key], 0);
  return { gifts: sum("gifts"), collectedCents: sum("collectedCents"), refundedCents: sum("refundedCents"), returnedCents: sum("returnedCents"), netCents: sum("netCents") };
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

/** The donor lines behind the CSV and the Excel "Donors" sheet. A link nobody has given to keeps one empty line. */
function donorLines(rows: LinkReportRow[]): { link: string; donor: LinkDonor | null }[] {
  return rows.flatMap<{ link: string; donor: LinkDonor | null }>((r) => (r.donors.length ? r.donors.map((d) => ({ link: r.name, donor: d })) : [{ link: r.name, donor: null }]));
}

export const shortDate = (date: Date | null, timeZone: string) => (date ? date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone }) : "");

export function linkReportCsv(rows: LinkReportRow[], timeZone: string): string {
  return buildCsvExport(donorLines(rows), [
    { header: "Giving Link", value: (r) => r.link },
    { header: "Donor", value: (r) => r.donor?.name ?? "No successful gifts" },
    { header: "Email", value: (r) => r.donor?.email ?? "" },
    { header: "Gifts", value: (r) => String(r.donor?.gifts ?? 0), numeric: true },
    { header: "Amount", value: (r) => dollars(r.donor?.cents ?? 0), numeric: true },
    { header: "Last Gift", value: (r) => shortDate(r.donor?.lastGiftAt ?? null, timeZone) },
  ]);
}

export async function linkReportWorkbook(rows: LinkReportRow[], organizationName: string, timeZone: string): Promise<ExcelJS.Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = organizationName;
  const sheet = workbook.addWorksheet("Giving links", { views: [{ state: "frozen", ySplit: 1 }] });
  const money = { width: 16, style: { numFmt: "$#,##0.00" } };
  sheet.columns = [
    { header: "Giving Link", key: "name", width: 34 },
    { header: "Page Title", key: "title", width: 34 },
    { header: "Status", key: "status", width: 12 },
    { header: "Gifts", key: "gifts", width: 8 },
    { header: "Collected", key: "collected", ...money },
    { header: "Refunded", key: "refunded", ...money },
    { header: "Returned", key: "returned", ...money },
    { header: "Net", key: "net", ...money },
  ];
  const values = (r: ReturnType<typeof linkReportTotals>) => ({
    gifts: r.gifts,
    collected: r.collectedCents / 100,
    refunded: r.refundedCents / 100,
    returned: r.returnedCents / 100,
    net: r.netCents / 100,
  });
  for (const r of rows) sheet.addRow({ name: r.name, title: r.title, status: r.status, ...values(r) });
  sheet.addRow({ name: "Total", ...values(linkReportTotals(rows)) }).font = { bold: true };
  sheet.getRow(1).font = { bold: true };

  const donors = workbook.addWorksheet("Donors", { views: [{ state: "frozen", ySplit: 1 }] });
  donors.columns = [
    { header: "Giving Link", key: "link", width: 34 },
    { header: "Donor", key: "name", width: 28 },
    { header: "Email", key: "email", width: 32 },
    { header: "Gifts", key: "gifts", width: 8 },
    { header: "Amount", key: "amount", ...money },
    { header: "Last Gift", key: "last", width: 14 },
  ];
  for (const { link, donor } of donorLines(rows)) {
    donors.addRow({ link, name: donor?.name ?? "No successful gifts", email: donor?.email ?? "", gifts: donor?.gifts ?? 0, amount: (donor?.cents ?? 0) / 100, last: shortDate(donor?.lastGiftAt ?? null, timeZone) });
  }
  donors.getRow(1).font = { bold: true };
  return workbook.xlsx.writeBuffer();
}
