import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({ link: vi.fn(), links: vi.fn(), donor: vi.fn(), report: vi.fn(), scopedDonors: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { givingLink: { findFirst: db.link, findMany: db.links }, donor: { findFirst: db.donor } } }));
vi.mock("@/lib/reporting/donorReport", () => ({ queryDonorReport: db.report }));
vi.mock("@/lib/auth/viewScope", () => ({ resolveViewScope: vi.fn().mockResolvedValue({}) }));
vi.mock("@/lib/auth/scopes", () => ({ buildGivingLinkListScope: () => ({ churchId: "church-A" }), resolveScopedDonorIds: db.scopedDonors }));
vi.mock("../screens", () => ({ screensFor: (_a: unknown, menu: string[] | null) => (menu ?? ["/merchant/donors", "/merchant/giving-links"]).map((href) => ({ href })) }));
vi.mock("../chatTools", () => ({ safeName: (n: string | null) => (n && !n.includes("@") ? n : "Unnamed donor") }));

import { answerCsv, answerPlainText } from "../answerExport";
import { searchMentions } from "../mentions";
import { describePage } from "../pageContext";
import { pageRecord } from "../pageRecord";
import { mentionAt } from "@/components/merchant/AskComposer";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";

const auth = { userId: "u1", churchId: "church-A" } as unknown as MerchantAuthContext;
const row = { donorId: "d1", donorName: "Ann Lee", lifetimeGivingCents: 5000, donationCount: 2, firstDonationDate: new Date("2026-01-02"), lastDonationDate: new Date("2026-03-04") };

beforeEach(() => {
  vi.clearAllMocks();
  db.scopedDonors.mockResolvedValue(null);
  db.report.mockResolvedValue({ rows: [row] });
});

describe("ask about this page", () => {
  it("recognises only donor and giving link addresses", () => {
    expect(pageRecord("/merchant/donors/d1")).toEqual({ kind: "donor", id: "d1" });
    expect(pageRecord("/merchant/donors?id=d2")).toEqual({ kind: "donor", id: "d2" });
    expect(pageRecord("/merchant/giving-links/g1/")).toEqual({ kind: "giving_link", id: "g1" });
    for (const path of ["/merchant/donors", "/merchant/donors/matches", "/merchant/giving-links/create", "/merchant/payments/p1", "/merchant/donors/a b", 7]) {
      expect(pageRecord(path)).toBeNull();
    }
  });

  it("reads the donor inside the signed-in organization only", async () => {
    db.donor.mockResolvedValue({ name: "Ann Lee" });
    expect(await describePage(auth, "/merchant/donors/d1", null)).toContain('"Ann Lee": $50.00 in 2 gifts');
    expect(db.donor.mock.calls[0][0].where).toEqual({ id: "d1", churchId: "church-A" });
    db.donor.mockResolvedValue(null);
    expect(await describePage(auth, "/merchant/donors/other-org", null)).toBeNull();
  });

  it("says nothing about a donor outside the user's view, or a screen they don't have", async () => {
    db.scopedDonors.mockResolvedValue(["someone-else"]);
    expect(await describePage(auth, "/merchant/donors/d1", null)).toBeNull();
    expect(await describePage(auth, "/merchant/donors/d1", ["/merchant/giving-links"])).toBeNull();
    expect(db.donor).not.toHaveBeenCalled();
  });
});

describe("@ names", () => {
  it("finds the @ being typed, not an email address", () => {
    expect(mentionAt("gifts from @ann le", 18)).toEqual({ start: 11, query: "ann le" });
    expect(mentionAt("write to a@b.com", 16)).toBeNull();
  });

  it("returns donor and link names the user may see", async () => {
    db.links.mockResolvedValue([{ internalName: "Annual fund" }]);
    expect((await searchMentions(auth, null, "ann")).map((m) => m.name)).toEqual(["Ann Lee", "Annual fund"]);
    expect((await searchMentions(auth, ["/merchant/giving-links"], "ann")).map((m) => m.type)).toEqual(["giving_link"]);
    expect(await searchMentions(auth, null, "a")).toEqual([]);
  });
});

describe("copy and download", () => {
  const answer = "Top gifts:\n| Donor | Amount |\n|---|---|\n| =HYPERLINK(1) | $1,200.00 |\n| Ann, Lee | -$5.00 |";

  it("keeps a typed formula from running in a spreadsheet", () => {
    expect(answerPlainText(answer)).toContain("'=HYPERLINK(1)\t$1,200.00");
    const csv = answerCsv(answer)!;
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv).toContain('"Ann, Lee"');
    expect(csv).toContain("'=HYPERLINK(1),1200.00");
    expect(csv).toContain('"Ann, Lee",-5.00');
  });

  it("offers no file when there is no table", () => {
    expect(answerCsv("Just words.")).toBeNull();
  });
});
