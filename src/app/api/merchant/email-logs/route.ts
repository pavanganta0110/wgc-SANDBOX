import { NextResponse } from "next/server";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { isAuthError } from "@/lib/auth/errors";
import { toSafeErrorResponse } from "@/lib/utils/errorNormalizer";
import { loadEmailLogsList } from "@/lib/emailLogs/loadEmailLogsList";
import { buildEmailLogScope, resolveEmailLogAccess } from "@/lib/emailLogs/emailLogAccess";

export async function GET(req: Request) {
  let auth;
  try {
    auth = await requireMerchantSession();
  } catch (err) {
    if (isAuthError(err)) return toSafeErrorResponse(err.message, err.status);
    throw err;
  }
  const { canView, ownerUserId } = await resolveEmailLogAccess(auth);
  if (!canView) return toSafeErrorResponse("You don't have access to email logs.", 403);

  const { searchParams } = new URL(req.url);
  const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);

  const result = await loadEmailLogsList(
    auth.churchId,
    {
      category: searchParams.get("category") || undefined,
      status: searchParams.get("status") || undefined,
      search: searchParams.get("search")?.trim() || undefined,
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
    },
    await buildEmailLogScope(auth.churchId, ownerUserId),
    page
  );

  return NextResponse.json(result);
}
