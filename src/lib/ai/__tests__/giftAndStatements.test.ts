import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({ report: vi.fn(), duplicate: vi.fn(), eligible: vi.fn(), donors: vi.fn(), statements: vi.fn(), scoped: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { donor: { findMany: db.donors }, annualDonationStatement: { findMany: db.statements }, fund: { findMany: vi.fn().mockResolvedValue([]) } } }));
vi.mock("@/lib/reporting/donorReport", () => ({ queryDonorReport: db.report }));
vi.mock("@/lib/donations/checkExternalDonationDuplicate", () => ({ findPossibleDuplicateExternalDonation: db.duplicate }));
vi.mock("@/lib/donors/yearEndStatements", () => ({ findEligibleDonorsForYear: db.eligible }));
vi.mock("@/lib/orgTimeZone", () => ({ getOrgTimeZone: vi.fn().mockResolvedValue("America/Chicago") }));
vi.mock("@/lib/auth/viewScope", () => ({ resolveViewScope: vi.fn().mockResolvedValue({}) }));
vi.mock("@/lib/auth/scopes", () => ({ resolveScopedDonorIds: db.scoped }));
vi.mock("@/lib/giving/fundPermissions", () => ({ allowedFundIdsFor: vi.fn().mockResolvedValue(null) }));
vi.mock("../chatTools", () => ({ safeName: (n: string | null) => n ?? "Unnamed donor" }));

import { prepareGift } from "../giftAction";
import { checkStatements } from "../statementsAction";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";

const owner = { userId: "u1", churchId: "church-A", role: "owner", rawRole: "owner", permissionsJson: null } as unknown as MerchantAuthContext;
const viewer = { ...owner, role: "viewer", rawRole: "viewer" } as unknown as MerchantAuthContext;
const found = (...names: string[]) => ({ totalCount: names.length, rows: names.map((donorName, i) => ({ donorId: `d${i + 1}`, donorName })) });
const gift = { amount_dollars: 50, method: "CASH", donor_name: "Ann Lee", date: "2026-12-01" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: new Date("2026-12-08T18:00:00Z"), toFake: ["Date"] });
  db.report.mockResolvedValue(found("Ann Lee"));
  db.duplicate.mockResolvedValue(null);
  db.scoped.mockResolvedValue(null);
});

describe("record a cash or check gift", () => {
  it("prepares the record for the matched donor without saving anything", async () => {
    const { action, result } = await prepareGift(owner, gift, null);
    expect(action).toMatchObject({
      kind: "create",
      endpoint: "/api/merchant/donations/external",
      body: { donationAmountCents: 5000, donationDate: "2026-12-01", paymentMethod: "CASH", donorMode: "existing", donorId: "d1", sendReceipt: false },
    });
    expect(JSON.stringify(result)).not.toContain("d1");
  });

  it("asks rather than guess between donors, or add one unasked", async () => {
    db.report.mockResolvedValue(found("Ann Lee", "Ann Leigh"));
    await expect(prepareGift(owner, { ...gift, donor_name: "Ann" }, null)).rejects.toThrow("Several donors match");
    db.report.mockResolvedValue(found());
    await expect(prepareGift(owner, gift, null)).rejects.toThrow("new donor");
    const { action } = await prepareGift(owner, { ...gift, new_donor: true }, null);
    expect(action).toMatchObject({ body: { donorMode: "new", donorName: "Ann Lee" } });
  });

  it("warns when the same gift looks already recorded", async () => {
    db.duplicate.mockResolvedValue({ donationAmountCents: 5000, donationDate: new Date("2026-12-01") });
    const { action } = await prepareGift(owner, gift, null);
    expect(action.details[0][0]).toBe("Check first");
  });

  it("refuses a bad amount, a future date, a card, and a user without permission", async () => {
    await expect(prepareGift(owner, { ...gift, amount_dollars: 0 }, null)).rejects.toThrow("amount");
    await expect(prepareGift(owner, { ...gift, date: "2026-12-09" }, null)).rejects.toThrow("future");
    await expect(prepareGift(owner, { ...gift, date: "2026-02-31" }, null)).rejects.toThrow("date");
    await expect(prepareGift(owner, { ...gift, method: "CARD" }, null)).rejects.toThrow("cash or a check");
    await expect(prepareGift(viewer, gift, null)).rejects.toThrow("isn't allowed");
  });
});

describe("year-end statements", () => {
  it("counts who is missing details and warns while the year is still running", async () => {
    db.eligible.mockResolvedValue([{ donorId: "d1" }, { donorId: "d2" }]);
    db.donors.mockResolvedValue([{ id: "d1", name: "Ann", email: "ann@example.com" }, { id: "d2", name: "Bo", email: null }]);
    db.statements.mockResolvedValue([{ sentAt: null }]);
    const { result, action } = await checkStatements(owner, {}, null);
    expect(result).toMatchObject({ year: 2026, donorsWithGifts: 2, haveEmail: 1, missingEmail: 1, firstMissingEmailNames: ["Bo"], statementsMade: 1, statementsSent: 0 });
    expect(JSON.stringify(result)).toContain("wait until January");
    expect(action).toMatchObject({ kind: "open", href: "/merchant/donors/annual-statements?year=2026" });
    expect(db.eligible).toHaveBeenCalledWith("church-A", 2026);
  });

  it("gives nothing to someone limited to their own donors", async () => {
    db.scoped.mockResolvedValue(["d1"]);
    await expect(checkStatements(owner, {}, null)).rejects.toThrow("whole organization");
    expect(db.eligible).not.toHaveBeenCalled();
  });
});
