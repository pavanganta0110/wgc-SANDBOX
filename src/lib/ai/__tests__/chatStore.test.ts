import { beforeEach, describe, expect, it, vi } from "vitest";

const saved = new Map<string, string>();
const reply = (data: unknown, ok = true) => ({ ok, json: async () => data });
const create = { kind: "create", title: "New fund", details: [], endpoint: "/api/merchant/funds", body: {}, button: "Create", doneHref: "/merchant/funds" };

beforeEach(() => {
  saved.clear();
  vi.resetModules();
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  });
});

describe("Ask WGC chat store", () => {
  it("keeps the chat after a reload, only for the same user and organization", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ answer: "Ten dollars." })));
    const first = await import("@/lib/ai/chatStore");
    first.readChat("u1:c1");
    await first.askQuestion("/api/merchant/ask", "How much?", "haiku");
    vi.resetModules();
    const again = await import("@/lib/ai/chatStore");
    expect(again.readChat("u1:c1").turns.map((t) => t.text)).toEqual(["How much?", "Ten dollars."]);
    expect(again.readChat("u1:c2").turns).toEqual([]);
  });

  it("clears on New chat and ignores a reply still on its way", async () => {
    let finish: (value: unknown) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise((resolve) => (finish = resolve))));
    const store = await import("@/lib/ai/chatStore");
    store.readChat("u1:c1");
    const pending = store.askQuestion("/api/merchant/ask", "How much?", "haiku");
    store.clearChat();
    finish(reply({ answer: "late" }));
    await pending;
    expect(store.readChat("u1:c1").turns).toEqual([]);
  });

  it("saves a prepared item only once", async () => {
    const fetchMock = vi.fn(async (url: string) => reply(url.endsWith("/ask") ? { answer: "Ready.", actions: [create] } : {}));
    vi.stubGlobal("fetch", fetchMock);
    const store = await import("@/lib/ai/chatStore");
    store.readChat("u1:c1");
    await store.askQuestion("/api/merchant/ask", "Make a fund", "haiku");
    await Promise.all([store.confirmAction(1, 0), store.confirmAction(1, 0)]);
    await store.confirmAction(1, 0);
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/merchant/funds")).toHaveLength(1);
    expect(store.readChat("u1:c1").turns[1].actions?.[0].status).toBe("done");
  });

  it("puts a failed question back in the box", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: "Too many questions." }, false)));
    const store = await import("@/lib/ai/chatStore");
    store.readChat("u1:c1");
    await store.askQuestion("/api/merchant/ask", "How much?", "haiku");
    expect(store.readChat("u1:c1")).toMatchObject({ turns: [], unsent: "How much?", error: "Too many questions.", busy: false });
  });
});
