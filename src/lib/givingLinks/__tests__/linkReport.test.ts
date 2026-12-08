import { writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToBuffer } from "@react-pdf/renderer";

const db = vi.hoisted(() => ({
  givingLink: { findMany: vi.fn() },
  payment: { findMany: vi.fn() },
  finixTransfer: { findMany: vi.fn() },
  finixPaymentInstrumentSnapshot: { findMany: vi.fn() },
  donor: { findMany: vi.fn() },
  finixRefundOrReversal: { findMany: vi.fn() },
  bankReturn: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth/viewScope", () => ({ resolveViewScope: async () => ({}) }));
vi.mock("@/lib/auth/scopes", () => ({ buildGivingLinkListScope: () => ({ churchId: "c" }), buildFinixTransferScope: async () => ({ churchId: "c" }) }));

import { linkReportCsv, linkReportTotals, linkReportWorkbook, loadLinkReport, type LinkReportRow } from "../linkReport";
import LinkReportPdf from "../LinkReportPdf";

const row = (name: string, collectedCents: number): LinkReportRow => ({ name, title: `${name} page`, status: "ACTIVE", gifts: 2, collectedCents, refundedCents: 500, returnedCents: 0, netCents: collectedCents - 500, donors: [{ name, email: "a@example.com", gifts: 2, cents: collectedCents, lastGiftAt: new Date("2026-12-01T18:00:00Z") }] });
const rows = [row("Building Fund", 125000), row("=HYPERLINK(1) averyveryveryveryveryveryveryveryveryverylongname", 300)];

describe("giving link report", () => {
  it("totals every link and lists donors, names as text", () => {
    expect(linkReportTotals(rows)).toMatchObject({ gifts: 4, collectedCents: 125300, refundedCents: 1000, netCents: 124300 });
    const csv = linkReportCsv(rows, "America/Chicago");
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("a@example.com,2,1250.00,");
  });

  it("renders a PDF and an Excel file", async () => {
    const pdf = await renderToBuffer(LinkReportPdf({ rows, branding: { name: "Sample Org", logo: null, address: "1 Main St", contact: null }, generatedAt: "Dec 8, 2026", timeZone: "America/Chicago", periodLabel: "All time" }));
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    if (process.env.SAMPLE_PDF) writeFileSync(process.env.SAMPLE_PDF, pdf);
    expect((await linkReportWorkbook(rows, "Sample Org", "America/Chicago")).byteLength).toBeGreaterThan(1000);
  });

  it("groups each link's successful gifts by donor, naming card-only charges and hiding anonymous ones", async () => {
    db.givingLink.findMany.mockResolvedValue([{ id: "L1", internalName: "Gala", publicTitle: "Gala", status: "ACTIVE", expiresAt: null, successfulDonations: 3, totalCollectedCents: 600, refundedCents: 0, returnedCents: 0 }]);
    db.payment.findMany.mockResolvedValue([
      { finixTransferId: "t1", givingLinkId: "L1", donorId: "d1", isAnonymous: false },
      { finixTransferId: "t2", givingLinkId: "L1", donorId: null, isAnonymous: false },
      { finixTransferId: "t3", givingLinkId: "L1", donorId: "d1", isAnonymous: true },
    ]);
    db.finixTransfer.findMany.mockResolvedValue(
      ["t1", "t2", "t3"].map((id, i) => ({ finixTransferId: id, finixPaymentInstrumentId: `pi${i}`, amountCents: 100 * (i + 1), createdAtFinix: new Date(`2026-12-0${i + 1}T00:00:00Z`) })),
    );
    db.finixPaymentInstrumentSnapshot.findMany.mockResolvedValue([{ finixPaymentInstrumentId: "pi1", donorId: "d1" }]);
    db.donor.findMany.mockResolvedValue([{ id: "d1", name: "Sam Doe", email: "sam@example.com" }]);

    const [link] = await loadLinkReport({ churchId: "c" } as never);
    expect(link.donors.map((d) => [d.name, d.email, d.gifts, d.cents])).toEqual([
      ["Anonymous", "", 1, 300],
      ["Sam Doe", "sam@example.com", 2, 300],
    ]);
    // The role scope and success filter are applied to the payments themselves.
    expect(db.finixTransfer.findMany.mock.calls[0][0].where.AND[0]).toEqual({ churchId: "c" });
  });

  it("lists a donor saved twice under one email once, and totals a period from that period's gifts", async () => {
    db.givingLink.findMany.mockResolvedValue([{ id: "L1", internalName: "Gala", publicTitle: "Gala", status: "ACTIVE", expiresAt: null, successfulDonations: 99, totalCollectedCents: 99999, refundedCents: 0, returnedCents: 0 }]);
    db.payment.findMany.mockResolvedValue([
      { finixTransferId: "t1", givingLinkId: "L1", donorId: "d1", isAnonymous: false },
      { finixTransferId: "t2", givingLinkId: "L1", donorId: "d2", isAnonymous: false },
    ]);
    db.finixTransfer.findMany.mockClear();
    db.finixTransfer.findMany.mockResolvedValue([
      { finixTransferId: "t1", finixPaymentInstrumentId: null, amountCents: 1000, createdAtFinix: new Date("2026-12-01T00:00:00Z") },
      { finixTransferId: "t2", finixPaymentInstrumentId: null, amountCents: 500, createdAtFinix: new Date("2026-12-02T00:00:00Z") },
    ]);
    db.finixPaymentInstrumentSnapshot.findMany.mockResolvedValue([]);
    db.donor.findMany.mockResolvedValue([
      { id: "d1", name: "pavan g", email: "P@Example.com" },
      { id: "d2", name: "Pavan G", email: "p@example.com " },
    ]);
    db.finixRefundOrReversal.findMany.mockResolvedValue([{ finixOriginalTransferId: "t1", amountCents: 300 }]);
    db.bankReturn.findMany.mockResolvedValue([{ originalTransferId: "t2", amountCents: 500 }]);

    const period = { gte: new Date("2026-12-01T00:00:00Z") };
    const [link] = await loadLinkReport({ churchId: "c" } as never, { period });
    expect(link).toMatchObject({ gifts: 2, collectedCents: 1500, refundedCents: 300, returnedCents: 500, netCents: 700 });
    expect(link.donors).toMatchObject([{ name: "Pavan G", email: "p@example.com", gifts: 2, cents: 1500 }]);
    expect(db.finixTransfer.findMany.mock.calls[0][0].where.AND).toContainEqual({ createdAtFinix: period });
  });
});
