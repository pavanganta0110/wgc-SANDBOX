import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { toUnanswered } from "../questionLog";
import { assistantCatalog, summarizeQuestions } from "../questionReport";

describe("question log", () => {
  it("strips emails, amounts and dates from an unanswered summary", () => {
    expect(toUnanswered({ area: "events", summary: "refund $250 ticket for a@b.com on 12/07/2026" })).toEqual({ area: "events", summary: "refund ticket for on" });
    expect(toUnanswered({ area: "nonsense" })).toEqual({ area: "other", summary: "" });
  });

  it("counts topics and groups the same unanswered question", () => {
    const missed = { area: "events", summary: "close registration" };
    const report = summarizeQuestions([
      { churchId: "a", metadata: { toolsUsed: ["giving_totals", "giving_totals"] } },
      { churchId: "a", metadata: { toolsUsed: ["read_help"], helpTopics: ["refunds"] } },
      { churchId: "b", metadata: { toolsUsed: ["note_unanswered"], unanswered: [missed] } },
      { churchId: "b", metadata: { unanswered: [{ ...missed, summary: "Close registration" }] } },
      { churchId: "b", metadata: null },
    ]);
    expect(report.questions).toBe(5);
    expect(report.organizations).toBe(2);
    expect(report.unanswered).toEqual([{ area: "events", summary: "close registration", count: 2 }]);
    expect(report.topics.map((t) => t.topic)).toEqual(["Giving totals", "How to: refund a payment, fully or partly", "Other (a short reply or a screen link)"]);
    expect(report.topics.every((t) => t.count === 1)).toBe(true);
  });
});

describe("token use", () => {
  it("adds up each model's tokens and cost, leaving out uncounted questions", () => {
    const { usage } = summarizeQuestions([
      { churchId: "a", metadata: { model: "haiku", inputTokens: 6000, outputTokens: 400 } },
      { churchId: "a", metadata: { model: "haiku", inputTokens: 4000, outputTokens: 600 } },
      { churchId: "a", metadata: { model: "sonnet", inputTokens: 10_000, outputTokens: 500 } },
      { churchId: "a", metadata: { model: "haiku" } },
    ]);
    expect(usage.map((u) => [u.questions, u.inputTokens, u.outputTokens])).toEqual([[2, 10_000, 1000], [1, 10_000, 500]]);
    expect(usage[0].costDollars).toBeCloseTo(0.0015);
    expect(usage[1].costDollars).toBeCloseTo(0.025);
  });
});

describe("assistant catalog", () => {
  it("lists every lookup with a readable name", () => {
    const { lookups, articles } = assistantCatalog();
    expect(lookups).toHaveLength(23);
    for (const l of lookups) expect(l.name, l.name).not.toContain("_");
    expect(articles.length).toBeGreaterThan(0);
  });
});
