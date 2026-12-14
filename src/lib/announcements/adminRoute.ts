import { NextResponse } from "next/server";
import { requireMfaVerifiedAdminSession } from "@/lib/auth/requireAdminSession";
import { isAuthError } from "@/lib/auth/errors";
import { AnnouncementError } from "@/lib/announcements/send";

/** Every announcement route: a two-factor-verified WGC admin, or the error response to return. */
export async function adminOrResponse() {
  try {
    return { session: await requireMfaVerifiedAdminSession() };
  } catch (err) {
    if (isAuthError(err)) return { response: NextResponse.json({ error: err.message }, { status: err.status }) };
    throw err;
  }
}

export function errorResponse(err: unknown) {
  if (err instanceof AnnouncementError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error("announcement route failed:", err);
  return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}

export const MAX_SUBJECT = 150;
export const MAX_BODY = 8000;
