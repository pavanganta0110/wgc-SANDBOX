import { describe, it, expect, vi, beforeEach } from "vitest";

const create = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create }; } }));

import { draftAnnouncement } from "../aiDraft";

beforeEach(() => {
  vi.resetAllMocks();
  process.env.AI_CHAT_ENABLED = "true";
});

describe("AI draft", () => {
  it("returns the subject and message the model wrote", async () => {
    create.mockResolvedValue({ content: [{ type: "text", text: "SUBJECT:  Hello \n\n Hi {{firstName}}, x " }] });
    expect(await draftAnnouncement("tell them about X")).toEqual({ subject: "Hello", bodyText: "Hi {{firstName}}, x" });
    expect(create.mock.calls[0][0].system).toMatch(/Never invent/);
    // This model refuses a forced tool choice, so none may be sent.
    expect(create.mock.calls[0][0]).not.toHaveProperty("tool_choice");
    expect(create.mock.calls[0][0]).not.toHaveProperty("tools");
  });
  it("is refused when AI is switched off, and with no notes", async () => {
    process.env.AI_CHAT_ENABLED = "false";
    await expect(draftAnnouncement("x")).rejects.toThrow(/switched off/);
    process.env.AI_CHAT_ENABLED = "true";
    await expect(draftAnnouncement("   ")).rejects.toThrow(/first/);
    expect(create).not.toHaveBeenCalled();
  });
  it("sends the current draft along when revising", async () => {
    create.mockResolvedValue({ content: [{ type: "text", text: "SUBJECT: S\n\nB" }] });
    await draftAnnouncement("shorter", { subject: "Old", bodyText: "Old body" });
    expect(create.mock.calls[0][0].messages[0].content).toContain("Old body");
  });
  it("fails clearly when the model returns nothing usable", async () => {
    create.mockResolvedValue({ content: [{ type: "text", text: "sorry" }] });
    await expect(draftAnnouncement("x")).rejects.toThrow(/could not write/);
  });
});
