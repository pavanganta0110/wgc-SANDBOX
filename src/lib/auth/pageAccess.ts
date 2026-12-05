import { redirect } from "next/navigation";
import { requireMerchantSession, type MerchantAuthContext } from "./requireMerchantSession";
import { isAuthError } from "./errors";
import { hasPermission } from "./permissions";
import { isForcedToOwnData } from "./scopes";
import { resolveViewAsAuth } from "./viewAsAccess";
import { resolveViewScope, type ViewScope } from "./viewScope";
import type { PermissionKey } from "./roles";
import { getDonorPermissions, type DonorPermissions } from "@/lib/donors/donorPermissions";

/**
 * Access gates for pages and read APIs. Each one requires the signed-in user AND, while "viewing as"
 * a teammate, that teammate, to be allowed. Viewing as someone can only ever narrow access.
 * Row-level narrowing ("only their own records") lives in scopes.ts.
 */

/** May see data covering the whole organization. A fundraiser never may, whatever their overrides. */
export function canReadOrganizationData(auth: MerchantAuthContext): boolean {
  return hasPermission(auth, "canViewAllTransactions") && !isForcedToOwnData(auth);
}

/** The signed-in user's own scope, ignoring "view as". For writes, which are checked against the real user. */
export function ownViewScope(auth: MerchantAuthContext): ViewScope {
  return canReadOrganizationData(auth) ? { kind: "organization" } : { kind: "currentUser" };
}

/** The viewed teammate's context, including their user id, or `auth` itself when not viewing as anyone. */
export async function viewedContext(auth: MerchantAuthContext): Promise<MerchantAuthContext> {
  const viewAuth = await resolveViewAsAuth(auth);
  if (viewAuth === auth) return auth;
  const { effective } = await resolveViewScope(auth);
  return effective.kind === "user" ? { ...viewAuth, userId: effective.userId } : viewAuth;
}

/** The one rule behind every gate here: the signed-in user AND any viewed teammate must pass. */
export async function allowedAsViewed(auth: MerchantAuthContext, allowed: (a: MerchantAuthContext) => boolean): Promise<boolean> {
  return allowed(auth) && allowed(await viewedContext(auth));
}

export function hasPermissionAsViewed(auth: MerchantAuthContext, permission: PermissionKey): Promise<boolean> {
  return allowedAsViewed(auth, (a) => hasPermission(a, permission));
}

/** For summaries that cannot be narrowed to one person's records. */
export function canReadOrganizationDataAsViewed(auth: MerchantAuthContext): Promise<boolean> {
  return allowedAsViewed(auth, canReadOrganizationData);
}

/** Integration connection details, configuration and sync history. */
export function canViewIntegrations(auth: MerchantAuthContext): Promise<boolean> {
  return allowedAsViewed(auth, (a) => hasPermission(a, "canManageOrgSettings") || hasPermission(a, "canManageIntegrations"));
}

/** Impersonating WGC admins act with the merchant owner's page access. */
function donorPermissionsFor(auth: MerchantAuthContext): DonorPermissions {
  return getDonorPermissions(auth.impersonation ? "owner" : auth.rawRole);
}

/** Email/text campaigns go to the whole donor list: organization-level roles only. */
export function canViewGivingCampaigns(auth: MerchantAuthContext): Promise<boolean> {
  return allowedAsViewed(auth, (a) => donorPermissionsFor(a).canView && a.role !== "viewer" && canReadOrganizationData(a));
}

/** allowRestrictedAccess=true: these gates answer "who", and leave billing-state gating as each page had it. */
async function pageSession(): Promise<MerchantAuthContext> {
  try {
    return await requireMerchantSession(true);
  } catch (err) {
    if (isAuthError(err)) redirect("/merchant/login");
    throw err;
  }
}

export async function requireGivingCampaignsPage(): Promise<{ auth: MerchantAuthContext; permissions: DonorPermissions }> {
  const auth = await pageSession();
  if (!(await canViewGivingCampaigns(auth))) redirect("/merchant/dashboard");
  return { auth, permissions: donorPermissionsFor(auth) };
}

/** The Settings and Company sections: owners and admins only. */
export async function requireOrganizationSettingsPage(): Promise<void> {
  const auth = await pageSession();
  if (!(await hasPermissionAsViewed(auth, "canManageOrgSettings"))) redirect("/merchant/dashboard");
}
