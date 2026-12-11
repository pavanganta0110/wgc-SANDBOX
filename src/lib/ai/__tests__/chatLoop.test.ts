import { describe, it, expect, vi, beforeEach } from "vitest";

const create = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = { messages: { create: (...a: unknown[]) => create(...a) } };
  },
}));
const runChatTool = vi.fn();
vi.mock("../chatTools", () => ({ CHAT_TOOLS: [], runChatTool: (...a: unknown[]) => runChatTool(...a) }));
vi.mock("../actionTools", () => ({ ACTION_TOOLS: [], ToolInputError: class extends Error {}, isActionTool: () => false, runActionTool: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
const hasAskAddon = vi.hoisted(() => vi.fn());
vi.mock("@/lib/billing/aiAddon", () => ({ hasAskAddon }));

const session = vi.fn();
vi.mock("@/lib/auth/requireMerchantSession", () => ({ requireMerchantSession: () => session() }));
const usage = vi.hoisted(() => ({ reserveQuestion: vi.fn(), finishQuestion: vi.fn() }));
vi.mock("../usageLimit", () => usage);
vi.mock("@/lib/orgTimeZone", () => ({ getOrgTimeZone: vi.fn().mockResolvedValue("America/Chicago") }));

import { answerQuestion } from "../chat";
import { POST } from "@/app/api/merchant/ask/route";

const auth = { userId: "u1", churchId: "church-A", role: "owner", rawRole: "owner", permissionsJson: null };
const ask = (text: string) =>
  POST(new Request("http://localhost/api/merchant/ask", { method: "POST", body: JSON.stringify({ messages: [{ role: "user", text }] }) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AI_CHAT_ENABLED", "true");
  hasAskAddon.mockResolvedValue(true);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  session.mockResolvedValue(auth);
  usage.reserveQuestion.mockResolvedValue({ ok: true, id: "row_1" });
  usage.finishQuestion.mockResolvedValue(undefined);
});

describe("answerQuestion", () => {
  it("runs the requested tool, returns the result to the model, then answers", async () => {
    create
      .mockResolvedValueOnce({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "giving_totals", input: { period: "this_month" } }] })
      .mockResolvedValueOnce({ stop_reason: "end_turn", content: [{ type: "text", text: "$125.00 this month." }] });
    runChatTool.mockResolvedValue({ total: "$125.00" });

    const out = await answerQuestion(auth as never, [{ role: "user", text: "How much?" }], "haiku", "2026-12-07");

    expect(out).toEqual({ answer: "$125.00 this month.", toolsUsed: ["giving_totals"], actions: [], helpTopics: [], unanswered: [], usage: { inputTokens: 0, outputTokens: 0 }, suggestions: ["How much came in last month?", "Which giving link has collected the most?", "Download this year's donor report"], links: [{ label: "Successful payments, this month", href: "/merchant/transactions/payments?range=mtd&state=SUCCEEDED" }] });
    expect(runChatTool).toHaveBeenCalledWith(auth, "giving_totals", { period: "this_month" });
    expect(create.mock.calls[1][0].messages.at(-1).content[0]).toMatchObject({ type: "tool_result", tool_use_id: "t1" });
  });

  it("stops after a few tool rounds", async () => {
    create.mockResolvedValue({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "giving_totals", input: {} }] });
    const out = await answerQuestion(auth as never, [{ role: "user", text: "loop" }], "haiku", "2026-12-07");
    expect(create).toHaveBeenCalledTimes(6);
    expect(out.answer).toMatch(/too many steps/);
  });
});

describe("POST /api/merchant/ask", () => {
  it("asks the model nothing when the organization has not added Ask WGC", async () => {
    session.mockResolvedValue({ churchId: "org_1", userId: "u1", role: "owner" });
    hasAskAddon.mockResolvedValue(false);
    const { POST } = await import("@/app/api/merchant/ask/route");
    const res = await POST(new Request("http://x/api/merchant/ask", { method: "POST", body: JSON.stringify({ messages: [{ role: "user", text: "hi" }] }) }));
    expect(res.status).toBe(402);
    expect(create).not.toHaveBeenCalled();
  });

  it("is not found when the chat is switched off", async () => {
    vi.stubEnv("AI_CHAT_ENABLED", "false");
    expect((await ask("hi")).status).toBe(404);
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses a user without donor access", async () => {
    session.mockResolvedValue({ ...auth, role: null, rawRole: "unknown" });
    expect((await ask("hi")).status).toBe(403);
    expect(create).not.toHaveBeenCalled();
  });

  it("asks the model nothing once the allowance is used", async () => {
    usage.reserveQuestion.mockResolvedValue({ ok: false, error: "Used up." });
    const res = await ask("How much?");
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Used up." });
    expect(create).not.toHaveBeenCalled();
  });

  it("records what the answer really used, with the warning if there is one", async () => {
    usage.reserveQuestion.mockResolvedValue({ ok: true, id: "row_1", notice: "80% used." });
    create.mockResolvedValueOnce({ stop_reason: "end_turn", content: [{ type: "text", text: "Hi." }], usage: { input_tokens: 100, output_tokens: 20 } });
    expect(await (await ask("hi")).json()).toMatchObject({ id: "row_1", answer: "Hi.", notice: "80% used." });
    expect(usage.finishQuestion).toHaveBeenCalledWith("row_1", expect.objectContaining({ model: "haiku", inputTokens: 100, outputTokens: 20 }));
  });

  it("never sends a card number to the model", async () => {
    expect((await ask("card 4111 1111 1111 1111")).status).toBe(400);
    expect(create).not.toHaveBeenCalled();
    expect(usage.reserveQuestion).not.toHaveBeenCalled();
  });
});

describe("assistant rules", () => {
  it("tells the model to stay on the platform and hand unanswered questions to Support", async () => {
    create.mockResolvedValueOnce({ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] });
    await answerQuestion(auth as never, [{ role: "user", text: "What is the weather?" }], "haiku", "2026-12-07");
    const instructions = create.mock.calls[0][0].system as string;
    expect(instructions).toContain("Only help with this giving platform");
    expect(instructions).toContain("never apologize for, correct, re-check or return to an earlier reply");
    expect(instructions).toContain("call open_screen with /merchant/support");
    expect(instructions).toContain("/merchant/support - Support");
  });
});

describe("POST /api/merchant/ask with progress", () => {
  it("sends each step as it happens, then the answer", async () => {
    create
      .mockResolvedValueOnce({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "giving_totals", input: {} }] })
      .mockResolvedValueOnce({ stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] });
    runChatTool.mockResolvedValue({});
    const res = await POST(new Request("http://localhost/api/merchant/ask", { method: "POST", headers: { Accept: "application/x-ndjson" }, body: JSON.stringify({ messages: [{ role: "user", text: "How much?" }] }) }));

    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.slice(0, 2)).toEqual([{ step: "Adding up your giving" }, { step: "Writing your answer" }]);
    expect(lines[2]).toMatchObject({ answer: "Done.", actions: [] });
  });
});
