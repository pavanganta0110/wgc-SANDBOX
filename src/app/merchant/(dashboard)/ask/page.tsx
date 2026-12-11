import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { resolveDashboardBrand } from "@/lib/organization/dashboardBrand";
import AskChat from "@/components/merchant/AskChat";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { hasPermission } from "@/lib/auth/permissions";
import { isAuthError } from "@/lib/auth/errors";
import { isAiChatEnabled } from "@/lib/ai/chat";
import AskAddonCard from "@/components/billing/AskAddonCard";
import { loadAskAddonCard } from "@/lib/billing/aiAddonCard";

export const dynamic = "force-dynamic";

export default async function AskPage() {
  if (!isAiChatEnabled()) notFound();
  let auth;
  try {
    auth = await requireMerchantSession();
  } catch (err) {
    if (isAuthError(err)) redirect("/merchant/login");
    throw err;
  }
  if (!hasPermission(auth, "canViewDonors")) redirect("/merchant/dashboard");
  const [church, user, cookieStore] = await Promise.all([
    prisma.church.findUnique({ where: { id: auth.churchId } }),
    prisma.user.findUnique({ where: { id: auth.userId }, select: { name: true } }),
    cookies(),
  ]);
  if (!church) redirect("/merchant/login");
  const addon = await loadAskAddonCard(auth);
  if (!addon.hasAccess) {
    if (church.partnerId) redirect("/merchant/dashboard");
    return (
      <div className="mx-auto max-w-2xl">
        <h2 className="text-2xl font-bold text-slate-900 mb-1">Stop digging through reports. Just ask.</h2>
        <p className="text-sm text-slate-500 mb-6">&ldquo;How much came in this month?&rdquo; &ldquo;Who hasn&rsquo;t given in 90 days?&rdquo;</p>
        <AskAddonCard data={addon} />
      </div>
    );
  }
  // Same name and logo as the dashboard header.
  const isDemoMode = cookieStore.has("wgc_demo_mode");
  const brand = resolveDashboardBrand(church);
  return (
    <AskChat
      owner={`${auth.userId}:${auth.churchId}`}
      orgLevel={auth.role === "owner" || auth.role === "admin"}
      orgName={isDemoMode ? "Grace Community Church" : church.name}
      logoUrl={isDemoMode ? null : brand?.logoUrl}
      // A WGC admin viewing an organization is not greeted by name.
      firstName={isDemoMode || auth.impersonation ? null : user?.name?.trim().split(/\s+/)[0]}
    />
  );
}
