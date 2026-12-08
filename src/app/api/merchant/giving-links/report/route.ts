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
import LinkReportPdf from "@/lib/givingLinks/LinkReportPdf";

export const maxDuration = 60;

/** POST {format: "zip"|"pdf"|"xlsx"|"csv", name?}. "zip" is one PDF per link. The organization and the links come from the session, never the body. */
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

  const body = (await req.json().catch(() => null)) as { format?: unknown; name?: unknown } | null;
  const format = body?.format;
  if (format !== "zip" && format !== "pdf" && format !== "xlsx" && format !== "csv") return NextResponse.json({ error: "Choose PDF, Excel or CSV." }, { status: 400 });
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 120) : "";

  const rows = await loadLinkReport(auth, name || undefined);
  if (rows.length === 0) {
    return NextResponse.json({ error: name ? `No giving link matches "${name}".` : "There are no giving links to report yet." }, { status: 404 });
  }

  const [branding, timeZone] = await Promise.all([loadOrganizationBranding(auth.churchId), getOrgTimeZone(auth.churchId)]);
  const filename = `${organizationFilenameSlug(branding?.name)}-giving-links.${format}`;
  if (format === "csv") return csvResponse(linkReportCsv(rows, timeZone), filename);
  if (format === "xlsx") return excelResponse(await linkReportWorkbook(rows, branding?.name ?? "Organization", timeZone), filename);

  const generatedAt = shortDate(new Date(), timeZone);
  const render = (links: typeof rows) => renderToBuffer(LinkReportPdf({ rows: links, branding, generatedAt, timeZone }));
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
