import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import vm from "vm";

const SOURCE = readFileSync(join(__dirname, "../../../public/embed/wgc-giving.js"), "utf-8");
const fn = (name: string) => SOURCE.match(new RegExp(`  function ${name}\\([\\s\\S]*?\\n  \\}\\n`))![0];

/** Runs the widget's real finishSubmit against a stubbed /donate reply. */
async function submit(reply: Record<string, unknown>) {
  const nodes: Record<string, any> = {
    form: { hidden: false },
    success: { hidden: true, heading: { textContent: "Thank you!" }, querySelector() { return this.heading; } },
    "success-message": { textContent: "" },
  };
  const calls = { renderSuccess: vi.fn(), showValidation: vi.fn(), mountFinixForCurrentMethod: vi.fn() };
  const context = {
    ...calls,
    WGC_ORIGIN: "https://example.test",
    q: (_state: unknown, selector: string) => nodes[selector.match(/data-role="([^"]+)"/)![1]] ?? null,
    setSubmitting: () => {},
    generateId: () => "new-attempt",
    fetch: async () => ({ ok: true, json: async () => ({ success: true, ...reply }) }),
  };
  const state = { slug: "s", clientAttemptId: "first-attempt", config: { amount: { type: "VARIABLE" }, organization: { name: "Grace Church" } } };
  vm.runInNewContext(`${fn("finishSubmit")}${fn("renderNotice")}finishSubmit(state, "tok", { amountCents: 103 });`, { ...context, state });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { ...calls, nodes, state };
}

describe("wgc-giving.js inline result", () => {
  it("shows UNKNOWN as being confirmed, with the form gone", async () => {
    const r = await submit({ state: "UNKNOWN", transferId: "TR1" });
    expect(r.nodes.success.heading.textContent).toBe("We Are Confirming Your Payment");
    expect(r.nodes["success-message"].textContent).toContain("Please do not pay again");
    expect(r.nodes.form.hidden).toBe(true);
    expect(r.renderSuccess).not.toHaveBeenCalled();
    expect(r.state.clientAttemptId).toBe("first-attempt");
  });

  it("shows a real FAILED result as declined and starts a fresh attempt", async () => {
    const r = await submit({ state: "FAILED" });
    expect(r.showValidation).toHaveBeenCalledWith(expect.anything(), expect.stringContaining("declined"));
    expect(r.renderSuccess).not.toHaveBeenCalled();
    expect(r.state.clientAttemptId).toBe("new-attempt");
  });

  it("keeps the thank-you for a succeeded or recurring gift", async () => {
    expect((await submit({ state: "SUCCEEDED" })).renderSuccess).toHaveBeenCalled();
    expect((await submit({ recurring: true })).renderSuccess).toHaveBeenCalled();
  });
});
