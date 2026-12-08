import { NextResponse } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { requirePermission } from "@/lib/auth/permissions";
import { isAuthError } from "@/lib/auth/errors";
import { csvResponse } from "@/lib/csvExport";
import { loadOrganizationBranding } from "@/lib/exports/organizationBranding";
import { excelResponse, organizationFilenameSlug } from "@/lib/reporting/export";
import { linkReportCsv, linkReportWorkbook, loadLinkReport } from "@/lib/givingLinks/linkReport";
import LinkReportPdf from "@/lib/givingLinks/LinkReportPdf";

/** POST {format: "pdf"|"xlsx"|"csv", name?}. The organization and the links come from the session, never the body. */
export async function POST(req: Request) {
  let auth;
  try {
    auth = await requireMerchantSession();
    requirePermission(auth, "canExportReports");
  } catch (err) {
    if (isAuthError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }

  const body = (await req.json().catch(() => null)) as { format?: unknown; name?: unknown } | null;
  const format = body?.format;
  if (format !== "pdf" && format !== "xlsx" && format !== "csv") return NextResponse.json({ error: "Choose PDF, Excel or CSV." }, { status: 400 });
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 120) : "";

  const rows = await loadLinkReport(auth, name || undefined);
  if (rows.length === 0) {
    return NextResponse.json({ error: name ? `No giving link matches "${name}".` : "There are no giving links to report yet." }, { status: 404 });
  }

  const branding = await loadOrganizationBranding(auth.churchId);
  const filename = `${organizationFilenameSlug(branding?.name)}-giving-links.${format}`;
  if (format === "csv") return csvResponse(linkReportCsv(rows), filename);
  if (format === "xlsx") return excelResponse(await linkReportWorkbook(rows, branding?.name ?? "Organization"), filename);

  const generatedAt = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" });
  const pdf = await renderToBuffer(LinkReportPdf({ rows, branding, generatedAt }));
  return new NextResponse(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"` },
  });
}
