import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const send = vi.fn();
vi.mock("resend", () => ({ Resend: class { emails = { send }; } }));
vi.mock("@/lib/prisma", () => ({ prisma: { orgEmailLog: { create: vi.fn() } } }));
vi.mock("@/lib/monitoring/resendHealth", () => ({ recordResendTechnicalFailure: vi.fn() }));

import { sendWgcEmail } from "@/lib/email";

const refused = { data: null, error: { name: "rate_limit_exceeded", message: "Too many requests" }, headers: { "retry-after": "1" } };
const ok = { data: { id: "em_1" }, error: null, headers: {} };
const options = { to: "a@example.test", subject: "s", title: "t", bodyHtml: "<p>x</p>" };

describe("sendWgcEmail when the provider says too many requests", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    send.mockReset();
    process.env.RESEND_API_KEY = "re_test";
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function run() {
    const pending = sendWgcEmail(options);
    await vi.runAllTimersAsync();
    return pending;
  }

  it("tries again and succeeds", async () => {
    send.mockResolvedValueOnce(refused).mockResolvedValueOnce(refused).mockResolvedValue(ok);
    expect((await run()).success).toBe(true);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("gives up after four retries", async () => {
    send.mockResolvedValue(refused);
    expect((await run()).success).toBe(false);
    expect(send).toHaveBeenCalledTimes(5);
  });

  it.each(["daily_quota_exceeded", "validation_error", "application_error"])("does not retry %s", async (name) => {
    send.mockResolvedValue({ data: null, error: { name, message: "no" }, headers: {} });
    expect((await run()).success).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not retry a thrown error, which may have been sent", async () => {
    send.mockRejectedValue(new Error("socket hang up"));
    expect((await run()).success).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
