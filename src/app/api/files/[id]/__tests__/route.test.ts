import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGetFileContent = vi.fn();
vi.mock("@/lib/finix/client", () => ({ finixClient: { getFileContent: (...a: unknown[]) => mockGetFileContent(...a) } }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth/session", () => ({ getAdminSession: vi.fn().mockResolvedValue({ email: "admin@example.org" }) }));
vi.mock("@/lib/auth/requireMerchantSession", () => ({ requireMerchantSession: vi.fn() }));

const { GET } = await import("../route");

async function download(bytes: number[], contentType: string | null) {
  mockGetFileContent.mockResolvedValue({ data: new Uint8Array(bytes).buffer, contentType });
  return GET(new Request("http://localhost/api/files/FILE_abc"), { params: Promise.resolve({ id: "FILE_abc" }) });
}

beforeEach(() => vi.clearAllMocks());

describe("GET /api/files/[id]", () => {
  it("names and labels a PDF that storage calls a generic file", async () => {
    const res = await download([0x25, 0x50, 0x44, 0x46, 0x2d], "application/octet-stream");
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toBe('inline; filename="FILE_abc.pdf"');
  });

  it("does the same for images", async () => {
    expect((await download([0x89, 0x50, 0x4e, 0x47], null)).headers.get("content-type")).toBe("image/png");
    expect((await download([0xff, 0xd8, 0xff, 0xe0], "application/octet-stream")).headers.get("content-type")).toBe("image/jpeg");
  });

  it("leaves other files as storage sent them", async () => {
    const res = await download([0x61, 0x2c, 0x62, 0x0a], "text/csv");
    expect(res.headers.get("content-type")).toBe("text/csv");
    expect(res.headers.get("content-disposition")).toBeNull();
  });
});
