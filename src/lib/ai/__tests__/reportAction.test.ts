import { describe, expect, it } from "vitest";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { prepareReport } from "@/lib/ai/reportAction";

const owner = { userId: "u", churchId: "c", role: "owner", rawRole: "owner", permissions: {} } as unknown as MerchantAuthContext;
const viewer = { ...owner, role: "viewer", rawRole: "viewer" } as unknown as MerchantAuthContext;
const definition = (input: unknown) => (prepareReport(owner, input, null).action.body as Record<string, unknown>).definition;

describe("prepare_report", () => {
  it("builds the definition the export route accepts", () => {
    expect(definition({ report: "donors", period: "last_year" })).toMatchObject({ reportType: "DONORS", dateRange: { key: "last_year" } });
    expect(definition({ report: "annual", year: 2025 })).toMatchObject({ reportType: "ANNUAL", dateRange: { key: "year", year: 2025 } });
    expect(definition({ report: "lapsed", days_without_giving: 180 })).toMatchObject({ filters: { segmentParams: { lapsedDays: 180 } } });
    expect(definition({ report: "donors", period: "custom", from: "2026-01-01", to: "2026-03-31" })).toMatchObject({ dateRange: { key: "custom" } });
  });

  it("refuses someone who can't export, a hidden Reporting screen and bad input", () => {
    expect(() => prepareReport(viewer, { report: "donors" }, null)).toThrow(/export/);
    expect(() => prepareReport(owner, { report: "donors" }, ["/merchant/dashboard"])).toThrow(/export/);
    expect(() => prepareReport(owner, { report: "everything" }, null)).toThrow(/which report/);
    expect(() => prepareReport(owner, { report: "donors", period: "custom" }, null)).toThrow(/dates/);
  });

  it("offers a PDF per giving link, or one link's", () => {
    expect(prepareReport(owner, { report: "giving_links" }, null).action).toMatchObject({ formats: ["zip", "pdf", "xlsx", "csv"], endpoint: "/api/merchant/giving-links/report", body: {} });
    expect(prepareReport(owner, { report: "giving_links", giving_link: " Building " }, null).action.body).toEqual({ name: "Building" });
    expect(prepareReport(owner, { report: "giving_links", period: "last_month" }, null).action.body).toEqual({ dateRange: { key: "prev_month" } });
    expect(prepareReport(owner, { report: "giving_links", year: 2026 }, null).action.body).toEqual({ dateRange: { key: "year", year: 2026 } });
    expect(() => prepareReport(viewer, { report: "giving_links" }, null)).toThrow(/export/);
    expect(() => prepareReport(owner, { report: "giving_links" }, ["/merchant/reporting"])).toThrow(/export/);
  });
});
