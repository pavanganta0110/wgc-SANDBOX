import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { GET } from "@/app/api/scorecard/config/route";

const read = (p: string) => readFileSync(path.join(process.cwd(), "public/scorecard", p), "utf8");

beforeEach(() => {
  delete process.env.SCORECARD_GIVING_LINK_SLUG;
  delete process.env.SCORECARD_META_PIXEL_ID;
  delete process.env.NEXT_PUBLIC_META_PIXEL_ID;
  delete process.env.SCORECARD_PIXEL_CONSENT;
});

describe("GET /api/scorecard/config", () => {
  it("gives the live giving link by default, and the sandbox's own when it is set", async () => {
    expect(await (await GET()).json()).toEqual({ givingLinkSlug: "IPHa4RsF8WlK", metaPixelId: "", pixelConsent: "optin" });
    process.env.SCORECARD_GIVING_LINK_SLUG = "sandboxSlug123";
    const res = await GET();
    expect(await res.json()).toMatchObject({ givingLinkSlug: "sandboxSlug123" });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("the Meta Pixel settings", () => {
  const cfg = async () => (await GET()).json();
  it("uses the site's pixel, lets the scorecard have its own, and can be switched off", async () => {
    process.env.NEXT_PUBLIC_META_PIXEL_ID = "1111111111111111";
    expect((await cfg()).metaPixelId).toBe("1111111111111111");
    process.env.SCORECARD_META_PIXEL_ID = "2222222222222222";
    expect((await cfg()).metaPixelId).toBe("2222222222222222");
    process.env.SCORECARD_META_PIXEL_ID = "off";
    expect((await cfg()).metaPixelId).toBe("");
  });

  it("asks before tracking unless opt-out is set on purpose", async () => {
    expect((await cfg()).pixelConsent).toBe("optin");
    process.env.SCORECARD_PIXEL_CONSENT = "optout";
    expect((await cfg()).pixelConsent).toBe("optout");
  });
});

describe("the scorecard pages", () => {
  it.each(["index.html", "tryagain/index.html"])("%s holds no giving-link slug; the button comes from the server's setting", (page) => {
    const html = read(page);
    expect(html).not.toContain("IPHa4RsF8WlK");
    expect(html).toContain("data-scorecard-giving");
    expect(html).toContain("/scorecard/giving-button.js");
  });

  it("the button loader reads the slug from the config route and adds the giving embed in button mode", () => {
    const js = read("giving-button.js");
    expect(js).toContain("/api/scorecard/config");
    expect(js).toContain("/embed/wgc-giving.js");
    expect(js).toContain('"data-wgc-mode", "button"');
    expect(js).not.toContain("IPHa4RsF8WlK");
  });
});
