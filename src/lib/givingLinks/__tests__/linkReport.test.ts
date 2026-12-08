import { writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToBuffer } from "@react-pdf/renderer";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { linkReportCsv, linkReportTotals, linkReportWorkbook, type LinkReportRow } from "../linkReport";
import LinkReportPdf from "../LinkReportPdf";

const row = (name: string, collectedCents: number): LinkReportRow => ({ name, title: `${name} page`, status: "ACTIVE", gifts: 2, collectedCents, refundedCents: 500, returnedCents: 0, netCents: collectedCents - 500 });
const rows = [row("Building Fund", 125000), row("=HYPERLINK(1) averyveryveryveryveryveryveryveryveryverylongname", 300)];

describe("giving link report", () => {
  it("totals every link and keeps negative money as numbers, names as text", () => {
    expect(linkReportTotals(rows)).toMatchObject({ gifts: 4, collectedCents: 125300, refundedCents: 1000, netCents: 124300 });
    const csv = linkReportCsv(rows);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain(",-2.00");
  });

  it("renders a PDF and an Excel file", async () => {
    const pdf = await renderToBuffer(LinkReportPdf({ rows, branding: { name: "Sample Org", logo: null, address: "1 Main St", contact: null }, generatedAt: "Dec 8, 2026" }));
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    if (process.env.SAMPLE_PDF) writeFileSync(process.env.SAMPLE_PDF, pdf);
    expect((await linkReportWorkbook(rows, "Sample Org")).byteLength).toBeGreaterThan(1000);
  });
});
