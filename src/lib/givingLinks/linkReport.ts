/**
 * Collected totals for each giving link: the same links and all-time counters the Giving Links screen shows,
 * limited to what this user is allowed to see there.
 */
import ExcelJS from "exceljs";
import { prisma } from "@/lib/prisma";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { buildGivingLinkListScope } from "@/lib/auth/scopes";
import { buildCsvExport } from "@/lib/csvExport";
import { resolveGivingLinkStatus } from "./status";

export interface LinkReportRow {
  name: string;
  title: string;
  status: string;
  gifts: number;
  collectedCents: number;
  refundedCents: number;
  returnedCents: number;
  netCents: number;
}

/** `name` narrows the report to the links whose name or page title contains it. */
export async function loadLinkReport(auth: MerchantAuthContext, name?: string): Promise<LinkReportRow[]> {
  const links = await prisma.givingLink.findMany({
    where: {
      ...buildGivingLinkListScope(auth, await resolveViewScope(auth)),
      ...(name ? { AND: [{ OR: [{ internalName: { contains: name, mode: "insensitive" } }, { publicTitle: { contains: name, mode: "insensitive" } }] }] } : {}),
    },
  });

  return (
    links
      .map((l) => ({
        name: l.internalName,
        title: l.publicTitle,
        status: resolveGivingLinkStatus(l),
        gifts: l.successfulDonations,
        collectedCents: l.totalCollectedCents,
        refundedCents: l.refundedCents,
        returnedCents: l.returnedCents,
        netCents: l.totalCollectedCents - l.refundedCents - l.returnedCents,
      }))
      // An archived link that took money stays in, so the totals don't lose it.
      .filter((r) => r.status !== "ARCHIVED" || r.gifts > 0 || r.collectedCents > 0)
      .sort((a, b) => b.netCents - a.netCents || a.name.localeCompare(b.name))
  );
}

export function linkReportTotals(rows: LinkReportRow[]) {
  const sum = (key: "gifts" | "collectedCents" | "refundedCents" | "returnedCents" | "netCents") => rows.reduce((total, r) => total + r[key], 0);
  return { gifts: sum("gifts"), collectedCents: sum("collectedCents"), refundedCents: sum("refundedCents"), returnedCents: sum("returnedCents"), netCents: sum("netCents") };
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

export function linkReportCsv(rows: LinkReportRow[]): string {
  return buildCsvExport(rows, [
    { header: "Giving Link", value: (r) => r.name },
    { header: "Page Title", value: (r) => r.title },
    { header: "Status", value: (r) => r.status },
    { header: "Gifts", value: (r) => String(r.gifts), numeric: true },
    { header: "Collected", value: (r) => dollars(r.collectedCents), numeric: true },
    { header: "Refunded", value: (r) => dollars(r.refundedCents), numeric: true },
    { header: "Returned", value: (r) => dollars(r.returnedCents), numeric: true },
    { header: "Net", value: (r) => dollars(r.netCents), numeric: true },
  ]);
}

export async function linkReportWorkbook(rows: LinkReportRow[], organizationName: string): Promise<ExcelJS.Buffer> {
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
  return workbook.xlsx.writeBuffer();
}
