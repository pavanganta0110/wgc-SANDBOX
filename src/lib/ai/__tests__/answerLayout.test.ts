import { describe, expect, it } from "vitest";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { answerBlocks, isNumeric } from "@/lib/ai/answerBlocks";
import { suggestNext } from "@/lib/ai/suggestions";

describe("answerBlocks", () => {
  it("reads a table between two sentences, and lists", () => {
    const blocks = answerBlocks("Top links:\n\n| Link | Net |\n|---|---:|\n| **Gala** | $5.00 |\n| Retreat |\n\nSteps:\n1. Open Donors\n2. Press Add\n- one");
    expect(blocks).toEqual([
      { type: "text", text: "Top links:" },
      { type: "table", header: ["Link", "Net"], rows: [["Gala", "$5.00"], ["Retreat", ""]] },
      { type: "text", text: "Steps:" },
      { type: "list", ordered: true, items: ["Open Donors", "Press Add"] },
      { type: "list", ordered: false, items: ["one"] },
    ]);
    expect(isNumeric("-$1,250.00")).toBe(true);
    expect(isNumeric("Oct 5")).toBe(false);
  });
});

describe("suggestNext", () => {
  const owner = { role: "owner", rawRole: "owner", permissions: {} } as unknown as MerchantAuthContext;
  const viewer = { ...owner, role: "viewer", rawRole: "viewer" } as unknown as MerchantAuthContext;

  it("offers up to three follow-ups, never the question just asked", () => {
    const next = suggestNext(owner, ["giving_totals"], "how much came in last month");
    expect(next).toEqual(["Which giving link has collected the most?", "Download this year's donor report"]);
    expect(suggestNext(owner, ["giving_link_results", "list_payments"], "x")).toHaveLength(3);
    expect(suggestNext(owner, [], "hello")).toEqual([]);
  });

  it("leaves out reports for someone who can't export", () => {
    expect(suggestNext(viewer, ["giving_link_results"], "x")).toEqual(["Create a giving link"]);
  });
});
