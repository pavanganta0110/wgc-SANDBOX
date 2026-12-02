import { describe, it, expect, vi, beforeEach } from "vitest";

const mockPrisma = { systemErrorGroup: { count: vi.fn() } };
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

const mockSendWgcEmail = vi.fn();
vi.mock("@/lib/email", () => ({ sendWgcEmail: mockSendWgcEmail }));

const mockRecipient = vi.fn();
vi.mock("../alertRecipients", () => ({ getAlertEmailRecipient: mockRecipient }));

async function loadModule() {
  vi.resetModules();
  return import("../firstErrorAlert");
}

const group = { id: "g1", service: "WGC API", route: "/api/embed/giving-pages/[slug]", severity: "ERROR", message: "Invalid `prisma.church.findUnique()` invocation: The column `Church.receiptUseDisplayName` does not exist in the current database." };

beforeEach(() => {
  vi.clearAllMocks();
  mockRecipient.mockReturnValue("support@example.com");
  mockPrisma.systemErrorGroup.count.mockResolvedValue(1);
  mockSendWgcEmail.mockResolvedValue({ success: true });
});

describe("diagnoseLikelyCause", () => {
  it("names the missing-column outage and points at a schema change", async () => {
    const { diagnoseLikelyCause } = await loadModule();
    const c = diagnoseLikelyCause("WGC API", group.message);
    expect(c).toMatch(/column that doesn't exist/);
    expect(c).toMatch(/prisma db push/);
  });

  it("recognises pool exhaustion, an unreachable database, and duplicates", async () => {
    const { diagnoseLikelyCause } = await loadModule();
    expect(diagnoseLikelyCause("Supabase", "Timed out fetching a new connection from the connection pool")).toMatch(/pool is exhausted/);
    expect(diagnoseLikelyCause("Supabase", "Can't reach database server at db.x:5432")).toMatch(/can't reach the database/);
    expect(diagnoseLikelyCause("WGC API", "Unique constraint failed on the fields: (`x`)")).toMatch(/unique constraint/);
  });

  it("admits when it does not recognise the error, rather than guessing", async () => {
    const { diagnoseLikelyCause } = await loadModule();
    expect(diagnoseLikelyCause("WGC API", "something odd")).toMatch(/No known pattern/);
  });
});

describe("notifyFirstError", () => {
  it("emails the reason: service, where, error, likely cause and a link", async () => {
    const { notifyFirstError } = await loadModule();
    await notifyFirstError(group, { wgcReference: "WGC-ABC123", release: "50425abe1234" });
    expect(mockSendWgcEmail).toHaveBeenCalledTimes(1);
    const arg = mockSendWgcEmail.mock.calls[0][0];
    expect(arg.to).toBe("support@example.com");
    expect(arg.subject).toMatch(/^New error — WGC API: /);
    expect(arg.bodyHtml).toContain("receiptUseDisplayName");
    expect(arg.bodyHtml).toContain("Likely cause");
    expect(arg.bodyHtml).toContain("/admin/system-health/errors/g1");
    expect(arg.bodyHtml).toContain("WGC-ABC123");
    expect(arg.bodyHtml).toContain("50425ab");
  });

  it("escapes HTML in the error text", async () => {
    const { notifyFirstError } = await loadModule();
    await notifyFirstError({ ...group, message: "bad <script>alert(1)</script>" });
    expect(mockSendWgcEmail.mock.calls[0][0].bodyHtml).not.toContain("<script>");
  });

  it("never emails about Resend (the broken channel)", async () => {
    const { notifyFirstError } = await loadModule();
    await notifyFirstError({ ...group, service: "Resend" });
    expect(mockSendWgcEmail).not.toHaveBeenCalled();
  });

  it("sends nothing when no alert recipient is configured", async () => {
    mockRecipient.mockReturnValue(null);
    const { notifyFirstError } = await loadModule();
    await notifyFirstError(group);
    expect(mockSendWgcEmail).not.toHaveBeenCalled();
  });

  it("stops after the hourly storm cap so a bad deploy can't bury the inbox", async () => {
    const { notifyFirstError, FIRST_ERROR_MAX_PER_HOUR } = await loadModule();
    mockPrisma.systemErrorGroup.count.mockResolvedValue(FIRST_ERROR_MAX_PER_HOUR + 1);
    await notifyFirstError(group);
    expect(mockSendWgcEmail).not.toHaveBeenCalled();
  });

  it("never throws, even if the send or the count fails", async () => {
    mockSendWgcEmail.mockRejectedValue(new Error("resend down"));
    const { notifyFirstError } = await loadModule();
    await expect(notifyFirstError(group)).resolves.toBeUndefined();
    mockPrisma.systemErrorGroup.count.mockRejectedValue(new Error("db down"));
    await expect(notifyFirstError(group)).resolves.toBeUndefined();
  });
});
