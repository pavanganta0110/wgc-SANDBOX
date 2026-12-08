import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { HELP_ARTICLES, HELP_TOOLS, helpForScreen, readHelp } from "../helpArticles";
import { screensFor } from "../screens";

const auth = (role: string) => ({ role, userId: "u1", churchId: "c1", permissionsJson: null }) as never;

describe("help articles", () => {
  it("every article points to a screen an owner can be sent to", () => {
    const hrefs = screensFor(auth("owner")).map((s) => s.href);
    for (const [id, article] of Object.entries(HELP_ARTICLES)) expect(hrefs, id).toContain(article.screen);
  });

  it("offers every article to the model", () => {
    const schema = HELP_TOOLS[0].input_schema as { properties: { topic: { enum: string[] } } };
    expect(schema.properties.topic.enum).toEqual(Object.keys(HELP_ARTICLES));
  });

  it("brings every article for a screen, keeping the role warning", () => {
    const steps = helpForScreen(auth("viewer"), "/merchant/transactions/payments");
    expect(steps.map((s) => s.article).join(" ")).toContain("Press Issue Refund");
    expect(steps.some((s) => "access" in s)).toBe(true);
    expect(helpForScreen(auth("owner"), "/merchant/dashboard")).toEqual([]);
  });

  it("says so when the user's role cannot do the task", () => {
    expect(readHelp(auth("owner"), { topic: "refunds" })).not.toHaveProperty("access");
    expect(readHelp(auth("viewer"), { topic: "refunds" })).toHaveProperty("access");
  });

  it("rejects an unknown topic, including built-in object keys", () => {
    expect(() => readHelp(auth("owner"), { topic: "toString" })).toThrow("no help article");
    expect(() => readHelp(auth("owner"), null)).toThrow("no help article");
  });
});
