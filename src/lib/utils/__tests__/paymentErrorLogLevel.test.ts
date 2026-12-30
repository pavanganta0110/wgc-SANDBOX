import { describe, it, expect, vi, afterEach } from "vitest";
import { toSafePaymentErrorResponse } from "@/lib/utils/errorNormalizer";

describe("payment refusal log level", () => {
  afterEach(() => vi.restoreAllMocks());

  const refuse = (action: string) =>
    toSafePaymentErrorResponse(new Error("refused"), "VALIDATION_ERROR", "message", true, { action });

  it("only warns for an unverified bank account", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(refuse("bankVerification").status).toBe(400);
    expect(warn).toHaveBeenCalledOnce();
    expect(error).not.toHaveBeenCalled();
  });

  it("still logs other refusals as errors", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    refuse("createPaymentInstrument");
    expect(error).toHaveBeenCalledOnce();
  });
});
