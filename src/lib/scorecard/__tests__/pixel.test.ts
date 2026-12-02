import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const read = (p: string) => readFileSync(path.join(process.cwd(), "public/scorecard", p), "utf8");
const source = read("pixel.js");
const flush = () => new Promise((r) => setTimeout(r, 0));

type Call = unknown[];
type Pixel = { track: (name: string, params?: object, opts?: object) => void };

/** Runs pixel.js against a stand-in browser. fbq is stubbed, so the loader snippet leaves it alone and nothing is fetched from Meta. */
async function run(opts: { url?: string; consent?: string; mode?: string; id?: string; gpc?: boolean; store?: Map<string, string> } = {}) {
  const store = opts.store ?? new Map<string, string>();
  if (opts.consent) store.set("wgc_analytics_consent", opts.consent);
  const calls: Call[] = [];
  const buttons: Array<{ textContent: string; click: () => void }> = [];
  const location = { href: opts.url ?? "https://fund.test/", search: new URL(opts.url ?? "https://fund.test/").search };
  const history = { state: null, replaceState: (_s: unknown, _t: string, u: string) => (location.href = new URL(u, "https://fund.test").href) };
  const el = () => {
    let handler = () => {};
    const node = { textContent: "", className: "", type: "", offsetHeight: 0, setAttribute() {}, appendChild() {}, remove() {}, addEventListener: (_: string, h: () => void) => (handler = h), click: () => handler() };
    return node;
  };
  const document = { createElement: (tag: string) => { const n = el(); if (tag === "button") buttons.push(n); return n; }, body: { style: {}, appendChild() {} } };
  const window: { fbq: (...a: unknown[]) => void; wgcPixel?: Pixel } = { fbq: (...a) => void calls.push(a) };
  const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  const fetch = async () => ({ ok: true, json: async () => ({ metaPixelId: opts.id ?? "1111111111111111", pixelConsent: opts.mode ?? "optin" }) });
  new Function("window", "document", "location", "history", "localStorage", "navigator", "fetch", source)(window, document, location, history, localStorage, { globalPrivacyControl: opts.gpc }, fetch);
  const pixel = window.wgcPixel!;
  return { pixel, calls, buttons, location, store, ready: async () => { await flush(); await flush(); } };
}
const events = (calls: Call[]) => calls.filter((c) => c[0] === "track" || c[0] === "trackCustom").map((c) => c[1]);

describe("the scorecard's Meta Pixel", () => {
  it("loads nothing until accepted, then sends what was waiting", async () => {
    const t = await run();
    t.pixel.track("Lead", {}, { eventId: "lead-1", once: "lead-1" });
    await t.ready();
    expect(t.calls).toEqual([]);
    t.buttons.find((b) => b.textContent === "Accept")!.click();
    expect(events(t.calls)).toEqual(["PageView", "Lead"]);
    expect(t.calls.at(-1)).toEqual(["track", "Lead", {}, { eventID: "lead-1" }]);
  });

  it("sends nothing after a decline, now or on a later visit", async () => {
    const t = await run();
    await t.ready();
    t.pixel.track("Lead");
    t.buttons.find((b) => b.textContent === "Decline")!.click();
    t.pixel.track("Lead");
    expect(t.calls).toEqual([]);
    const again = await run({ store: t.store });
    await again.ready();
    expect(again.calls).toEqual([]);
  });

  it("turns off automatic collection and counts a conversion once", async () => {
    const t = await run({ consent: "granted" });
    await t.ready();
    expect(t.calls[0]).toEqual(["set", "autoConfig", false, "1111111111111111"]);
    t.pixel.track("Purchase", { value: 100, currency: "USD" }, { eventId: "p-1", once: "p-1" });
    t.pixel.track("Purchase", { value: 100, currency: "USD" }, { eventId: "p-1", once: "p-1" });
    expect(events(t.calls)).toEqual(["PageView", "Purchase"]);
  });

  it("takes the payment id out of the address before the pixel reads it, and keeps ad parameters", async () => {
    const t = await run({ url: "https://fund.test/completescoreboard?transfer_id=TRabc&fbclid=x1", consent: "granted" });
    await t.ready();
    expect(t.location.href).toBe("https://fund.test/completescoreboard?fbclid=x1");
  });

  it.each(["?as=board", "?org=Grace", "?lead=abc123"])("stays out of invited and email-link visits (%s)", async (q) => {
    const t = await run({ url: `https://fund.test/${q}`, consent: "granted" });
    t.pixel.track("Lead");
    await t.ready();
    expect(t.calls).toEqual([]);
  });

  it("in opt-out mode loads at once, but not when the browser sends Global Privacy Control", async () => {
    const on = await run({ mode: "optout" });
    await on.ready();
    expect(events(on.calls)).toEqual(["PageView"]);
    const off = await run({ mode: "optout", gpc: true });
    await off.ready();
    expect(off.calls).toEqual([]);
  });

  it("does nothing with no pixel ID", async () => {
    const t = await run({ id: "", consent: "granted" });
    await t.ready();
    t.pixel.track("Lead");
    expect(t.calls).toEqual([]);
  });

  it("is on all three scorecard pages", () => {
    for (const p of ["index.html", "completescoreboard/index.html", "tryagain/index.html"]) expect(read(p)).toContain("/scorecard/pixel.js");
  });
});
