import { describe, it, expect } from "vitest";
import { verifyIdToken, isRefusedAuthCode, MalformedIdTokenError } from "../oauth";

describe("junk sent to the sign-in callbacks", () => {
  it.each(["abc", "a.b.c", `${Buffer.from("null").toString("base64url")}.b.c`])("calls %s a malformed token", async (token) => {
    await expect(verifyIdToken(token, "apple")).rejects.toBeInstanceOf(MalformedIdTokenError);
  });

  it("tells a refused code apart from a broken setup", () => {
    expect(isRefusedAuthCode('{ "error": "invalid_grant", "error_description": "Malformed auth code." }')).toBe(true);
    expect(isRefusedAuthCode('{ "error": "invalid_client" }')).toBe(false);
    expect(isRefusedAuthCode('{ "error": "redirect_uri_mismatch" }')).toBe(false);
  });
});
