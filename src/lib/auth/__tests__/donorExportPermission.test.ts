import { describe, it, expect } from "vitest";
import { canExportDonorRecords } from "@/lib/auth/permissions";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";

const auth = (role: MerchantAuthContext["role"], permissionsJson: unknown = null) =>
  ({ role, permissionsJson, isWgcAdmin: false }) as unknown as MerchantAuthContext;

describe("canExportDonorRecords", () => {
  it("allows owners and admins by default", () => {
    expect(canExportDonorRecords(auth("owner"))).toBe(true);
    expect(canExportDonorRecords(auth("admin"))).toBe(true);
  });

  it("is off for a fundraiser until Export reports is turned on", () => {
    expect(canExportDonorRecords(auth("fundraiser"))).toBe(false);
    expect(canExportDonorRecords(auth("fundraiser", { canExportReports: true }))).toBe(true);
  });

  it("does not let Export reports alone open donor data to a viewer", () => {
    expect(canExportDonorRecords(auth("viewer", { canExportReports: true }))).toBe(false);
  });

  it("respects Export reports being turned off for an admin", () => {
    expect(canExportDonorRecords(auth("admin", { canExportReports: false }))).toBe(false);
  });
});
