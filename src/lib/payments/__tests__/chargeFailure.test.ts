import { describe, it, expect, vi } from "vitest";
import { chargeFailureResponse, isDefinitiveRefusal } from "@/lib/payments/chargeFailure";

const finixError = (status: number | null, message = "Finix Error") => Object.assign(new Error(message), { status });

describe("isDefinitiveRefusal", () => {
  it("is true only when Finix clearly refused", () => {
    expect(isDefinitiveRefusal(finixError(400))).toBe(true);
    expect(isDefinitiveRefusal(finixError(422))).toBe(true);
    expect(isDefinitiveRefusal(finixError(429))).toBe(true);
  });

  it("is false whenever the money may have moved", () => {
    for (const status of [null, 408, 409, 500, 502, 503, 504]) expect(isDefinitiveRefusal(finixError(status))).toBe(false);
    expect(isDefinitiveRefusal(new Error("socket hang up"))).toBe(false);
    expect(isDefinitiveRefusal(finixError(422, "idempotency_id already used"))).toBe(false);
    expect(isDefinitiveRefusal(Object.assign(finixError(422), { details: { errors: [{ field: "idempotency_id" }] } }))).toBe(false);
  });
});

describe("chargeFailureResponse", () => {
  it("never says no charge was made when unsure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = chargeFailureResponse(finixError(null, "request timed out after 20000ms"), "No charge was made.");
    const body = await res.json();
    expect(res.status).toBe(503);
    expect(body).toMatchObject({ code: "PAYMENT_STATUS_UNCERTAIN", retryable: false });
    expect(body.message).not.toContain("No charge");
  });
});
