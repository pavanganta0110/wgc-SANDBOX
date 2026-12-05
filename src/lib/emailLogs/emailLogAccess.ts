import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { hasPermission } from "@/lib/auth/permissions";
import { isForcedToOwnData } from "@/lib/auth/scopes";
import { resolveViewAsAuth } from "@/lib/auth/viewAsAccess";

/**
 * The email log is organization-wide: a row records no team member it belongs
 * to, so it cannot be narrowed to "my" emails. It is therefore only readable by
 * someone who may see the whole organization's data. A fundraiser never may,
 * even with a canViewEmailLogs override.
 */
function canReadOrganizationEmailLog(auth: MerchantAuthContext): boolean {
  return hasPermission(auth, "canViewEmailLogs") && hasPermission(auth, "canViewAllTransactions") && !isForcedToOwnData(auth);
}

/**
 * The single gate for the Email Logs page, list API and resend API. While
 * "viewing as" a teammate, both the viewer and that teammate must be allowed.
 */
export async function resolveEmailLogAccess(auth: MerchantAuthContext): Promise<{ canView: boolean; canResend: boolean }> {
  const viewAuth = await resolveViewAsAuth(auth);
  const canView = canReadOrganizationEmailLog(auth) && canReadOrganizationEmailLog(viewAuth);
  const canResend = canView && hasPermission(auth, "canResendEmails") && hasPermission(viewAuth, "canResendEmails");
  return { canView, canResend };
}
