import { beforeEach, describe, expect, it, vi } from "vitest";

const record = vi.fn();
vi.mock("../recordTools", () => ({ runRecordTool: (...a: unknown[]) => record(...a) }));
vi.mock("../actionTools", () => ({ ToolInputError: class ToolInputError extends Error {} }));
const donorReport = vi.fn();
vi.mock("@/lib/reporting/donorReport", () => ({ queryDonorReport: (...a: unknown[]) => donorReport(...a) }));

import { dailySummary } from "../dailySummary";
import { ToolInputError } from "../actionTools";

const owner = { userId: "u", churchId: "c", role: "owner", rawRole: "owner", permissionsJson: null } as never;
const now = new Date("2026-12-08T12:00:00Z");

beforeEach(() => {
  record.mockImplementation(async (_auth, name: string, input: { status?: string }) => {
    if (name === "list_payments") return input.status === "failed" ? { count: 2, totalAmount: "$30.00" } : { count: 1, totalAmount: "$100.00" };
    if (name === "list_recurring") return { needingAttention: 1 };
    return { deposits: [{ amount: "$95.00", status: "SUCCEEDED", arrived: "2026-12-05", expectedArrival: null, created: null }] };
  });
  donorReport.mockResolvedValue({ rows: [{ firstDonationDate: new Date("2026-12-06T00:00:00Z") }, { firstDonationDate: new Date("2026-01-01T00:00:00Z") }] });
});

describe("daily summary", () => {
  it("shows what came in and what needs attention", async () => {
    const cards = await dailySummary(owner, null, now);
    expect(cards.map((c) => [c.id, c.value, c.detail, c.tone])).toEqual([
      ["received", "$100.00", "1 payment", "plain"],
      ["recurring", "1 needs attention", "Review before the money is lost", "attention"],
      ["failed", "2", "$30.00 did not go through", "attention"],
      ["donors", "1", "Say thank you while it's fresh", "good"],
      ["deposit", "$95.00", "Arrived Dec 5", "plain"],
    ]);
  });

  it("leaves out what the user may not see", async () => {
    record.mockImplementation(async (_auth, name: string) => {
      if (name === "list_deposits") throw new ToolInputError("no");
      return { count: 0, totalAmount: "$0.00", needingAttention: 0 };
    });
    expect((await dailySummary(owner, null, now)).map((c) => c.id)).toEqual(["received", "recurring", "failed", "donors"]);
  });
});
