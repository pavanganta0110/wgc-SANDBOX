import { NextResponse } from "next/server";
import JSZip from "jszip";
import { renderToBuffer } from "@react-pdf/renderer";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { requirePermission } from "@/lib/auth/permissions";
import { isAuthError } from "@/lib/auth/errors";
import { csvResponse } from "@/lib/csvExport";
import { loadOrganizationBranding } from "@/lib/exports/organizationBranding";
import { excelResponse, organizationFilenameSlug } from "@/lib/reporting/export";
import { linkReportCsv, linkReportWorkbook, loadLinkReport, shortDate } from "@/lib/givingLinks/linkReport";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { dateRangeSchema } from "@/lib/reporting/validation";
import { resolveReportDateRange, toPrismaDateFilter } from "@/lib/reporting/dateRange";
import { rangeLabel } from "@/lib/dateRangePresets";
import LinkReportPdf from "@/lib/givingLinks/LinkReportPdf";

export const maxDuration = 60;

/** POST {format: "zip"|"pdf"|"xlsx"|"csv", name?, dateRange?}. "zip" is one PDF per link. The organization and the links come from the session, never the body. */
export async function POST(req: Request) {
  let auth;
  try {
    auth = await requireMerchantSession();
    requirePermission(auth, "canExportReports");
    // The report names donors.
    requirePermission(auth, "canViewDonors");
  } catch (err) {
    if (isAuthError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }

  const body = (await req.json().catch(() => null)) as { format?: unknown; name?: unknown; dateRange?: unknown } | null;
  const format = body?.format;
  if (format !== "zip" && format !== "pdf" && format !== "xlsx" && format !== "csv") return NextResponse.json({ error: "Choose PDF, Excel or CSV." }, { status: 400 });
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 120) : "";

  const range = dateRangeSchema.safeParse(body?.dateRange ?? { key: "all" });
  if (!range.success) return NextResponse.json({ error: "Those dates aren't valid." }, { status: 400 });
  const { key, from, to, year } = range.data;
  const periodLabel = key === "all" ? "All time" : key === "year" ? `Year ${year}` : rangeLabel(key, from, to);

  const timeZone = await getOrgTimeZone(auth.churchId);
  const rows = await loadLinkReport(auth, { name: name || undefined, period: toPrismaDateFilter(resolveReportDateRange(range.data, timeZone)) });
  if (rows.length === 0) {
    return NextResponse.json({ error: name ? `No giving link matches "${name}".` : "There are no giving links to report yet." }, { status: 404 });
  }

  const branding = await loadOrganizationBranding(auth.churchId);
  const filename = `${organizationFilenameSlug(branding?.name)}-giving-links.${format}`;
  if (format === "csv") return csvResponse(linkReportCsv(rows, timeZone), filename);
  if (format === "xlsx") return excelResponse(await linkReportWorkbook(rows, branding?.name ?? "Organization", timeZone), filename);

  const generatedAt = shortDate(new Date(), timeZone);
  const render = (links: typeof rows) => renderToBuffer(LinkReportPdf({ rows: links, branding, generatedAt, timeZone, periodLabel }));
  if (format === "pdf") {
    return new NextResponse(new Uint8Array(await render(rows)), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"` },
    });
  }

  const zip = new JSZip();
  // Numbered, so two links with the same name don't overwrite each other.
  for (const [i, link] of rows.entries()) zip.file(`${String(i + 1).padStart(2, "0")}-${organizationFilenameSlug(link.name)}.pdf`, await render([link]));
  return new NextResponse(await zip.generateAsync({ type: "arraybuffer" }), {
    headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${filename}"` },
  });
}
