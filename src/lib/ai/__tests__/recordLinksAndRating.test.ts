import { beforeEach, describe, expect, it, vi } from "vitest";

const findFirst = vi.fn();
const update = vi.fn();
vi.mock("@/lib/prisma", () => ({ prisma: { dashboardAuditLog: { findFirst: (a: unknown) => findFirst(a), update: (a: unknown) => update(a) } } }));

import { summarizeQuestions } from "../questionReport";
import { rateAnswer } from "../rating";
import { recordLinks } from "../recordLinks";

const person = (role: "owner" | "fundraiser") => ({ userId: "u1", churchId: "c1", role, rawRole: role, isWgcAdmin: false, permissionsJson: null, impersonation: null }) as never;

describe("see these records", () => {
  it("carries the same period, status and donor to Payments", () => {
    expect(recordLinks(person("owner"), [{ name: "list_payments", input: { period: "last_month", status: "failed", donor_name: "Ann Lee" } }])).toEqual([
      { label: "Failed payments from Ann Lee, last month", href: "/merchant/transactions/payments?range=prev_month&state=FAILED&q=Ann+Lee" },
    ]);
  });

  it("shows at most two, newest lookup first, without repeats", () => {
    const calls = ["list_deposits", "list_refunds", "list_refunds", "list_disputes"].map((name) => ({ name, input: {} }));
    expect(recordLinks(person("owner"), calls).map((l) => l.label)).toEqual(["All disputes", "All refunds"]);
  });

  it("leaves out screens the user or the partner's menu doesn't have, and ones already offered", () => {
    expect(recordLinks(person("fundraiser"), [{ name: "list_deposits", input: {} }])).toEqual([]);
    expect(recordLinks(person("owner"), [{ name: "list_refunds", input: {} }], ["/merchant/donors"])).toEqual([]);
    expect(recordLinks(person("owner"), [{ name: "list_refunds", input: {} }], null, ["/merchant/transactions/refunds"])).toEqual([]);
  });

  it("has nothing for how-to or prepared items", () => {
    expect(recordLinks(person("owner"), [{ name: "read_help", input: {} }, { name: "prepare_fund", input: {} }])).toEqual([]);
  });
});

describe("thumbs up and down", () => {
  beforeEach(() => {
    findFirst.mockReset();
    update.mockReset();
  });

  it("marks only the user's own question and keeps what was already recorded", async () => {
    findFirst.mockResolvedValue({ metadata: { model: "haiku", inputTokens: 5 } });
    expect(await rateAnswer(person("owner"), "row1", "down")).toBe(true);
    expect(findFirst.mock.calls[0][0].where).toEqual({ id: "row1", churchId: "c1", actorUserId: "u1", action: "AI_CHAT_ASKED" });
    expect(update.mock.calls[0][0]).toEqual({ where: { id: "row1" }, data: { metadata: { model: "haiku", inputTokens: 5, rating: "down" } } });
  });

  it("changes nothing for someone else's question", async () => {
    findFirst.mockResolvedValue(null);
    expect(await rateAnswer(person("owner"), "other", "up")).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it("is counted on the admin report", () => {
    const report = summarizeQuestions([
      { churchId: "c1", metadata: { toolsUsed: ["list_payments"], rating: "down" } },
      { churchId: "c1", metadata: { toolsUsed: ["list_payments"], rating: "up" } },
    ]);
    expect(report.ratings).toEqual({ up: 1, down: 1 });
    expect(report.topics).toEqual([{ topic: "Payments", count: 2, down: 1 }]);
  });
});
