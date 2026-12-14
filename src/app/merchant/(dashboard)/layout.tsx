import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import Sidebar from "@/components/merchant/Sidebar";
import MobileSidebar from "@/components/merchant/MobileSidebar";
import LogoutButton from "@/components/merchant/LogoutButton";
import ComplianceBanner from "@/components/merchant/ComplianceBanner";
import BillingGateBanner from "@/components/merchant/BillingGateBanner";
import ImpersonationBanner from "@/components/merchant/ImpersonationBanner";
import { IMPERSONATION_COOKIE_NAME } from "@/lib/auth/impersonation";
import { PaymentModeProvider } from "@/components/merchant/PaymentModeContext";
import { resolveDashboardBrand } from "@/lib/organization/dashboardBrand";

import { ErrorBoundary } from "@/components/common/ErrorBoundary";
import { reconcileComplianceFormsForChurch, resolveComplianceStatus } from "@/lib/finix/sync/complianceForms";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { isAuthError } from "@/lib/auth/errors";
import { hasPermission } from "@/lib/auth/permissions";
import { allowedEmbeddedHrefs, limitEmbeddedMenuForRole } from "@/lib/partners/embeddedMenu";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { resolveViewAsAuth } from "@/lib/auth/viewAsAccess";
import { resolveEmailLogAccess } from "@/lib/emailLogs/emailLogAccess";
import ViewScopeSelector from "@/components/merchant/ViewScopeSelector";
import { isAiChatEnabled } from "@/lib/ai/chat";
import AskPanel from "@/components/merchant/AskPanel";
import { hasAskAddon } from "@/lib/billing/aiAddon";
import { canViewStudents } from "@/lib/students/access";

async function loadEmbeddedMenu(partnerId: string): Promise<string[] | null> {
  const partner = await prisma.partner.findUnique({ where: { id: partnerId }, select: { embeddedMenuJson: true } });
  return allowedEmbeddedHrefs(partner?.embeddedMenuJson);
}

export default async function MerchantDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Team-access Checkpoint 4D: this layout wraps every /merchant page and
  // was gated on the literal legacy "church_admin" role string — every
  // account migrated to owner/admin/fundraiser/viewer since the
  // Checkpoint 2 backfill was redirected to /merchant/login here. Migrated
  // to requireMerchantSession(), which accepts every normalized org role
  // and still fails closed for wgc_admin and disabled/stale sessions.
  // allowRestrictedAccess=true: the layout shell (nav, banner, logout) must
  // always render regardless of billing-access state — it's the enforcing
  // pages underneath (the default requireMerchantSession() call, gate ON)
  // that actually block feature access. See requireMerchantSession.ts and
  // the (dashboard)/error.tsx segment boundary.
  let auth;
  try {
    auth = await requireMerchantSession(true);
  } catch (err) {
    if (isAuthError(err)) {
      // A failed "View as Merchant" impersonation attempt (expired,
      // ended, or a target org disabled mid-session) still carries the
      // real identity of a WGC admin, not a merchant — send them back to
      // the admin login rather than the merchant one, so they land
      // somewhere their own credentials actually work.
      const cookieStore = await cookies();
      redirect(cookieStore.has(IMPERSONATION_COOKIE_NAME) ? "/admin/login" : "/merchant/login");
    }
    throw err;
  }

  // Independent of each other — complianceForm only depends on
  // auth.churchId, not on the church row — so these run as one parallel
  // round trip instead of two sequential ones.
  const [church, complianceForm] = await Promise.all([
    prisma.church.findUnique({ where: { id: auth.churchId } }),
    prisma.complianceForm.findFirst({
      where: { churchId: auth.churchId },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  if (!church) {
    redirect("/merchant/login");
  }

  // WGC platform-billing gate — the actual enforcement happens server-side
  // in requireMerchantSession() for every other page in this segment (see
  // (dashboard)/error.tsx); this banner is purely informational, shown
  // here because the layout always renders regardless of access state.
  const billingGateActive = auth.orgAccessState !== "NO_GATE" && auth.orgAccessState !== "TRIALING_OR_ACTIVE";

  const { after } = require("next/server");
  after(async () => {
    try {
      await reconcileComplianceFormsForChurch(auth.churchId);
    } catch (err) {
      console.error("Compliance sync background task failed:", err);
    }
  });

  const complianceStatus = resolveComplianceStatus(
    complianceForm ? { state: complianceForm.state, dueAt: complianceForm.dueAt } : null
  );

  // Dashboard scope dropdown (task 3) — only meaningful for someone who can
  // ever see more than their own activity. FUNDRAISER/VIEWER are already
  // hard-scoped to themselves everywhere via resolveViewScope, so the
  // selector (and its "every active team member" list) is hidden for them
  // rather than shown-but-inert.
  const canUseScopeSelector = hasPermission(auth, "canViewAllTransactions") || hasPermission(auth, "canViewAsUser");
  let scopeSelector: React.ReactNode = null;
  if (canUseScopeSelector) {
    const [viewScope, teamMembers] = await Promise.all([
      resolveViewScope(auth),
      hasPermission(auth, "canViewAsUser")
        ? prisma.user.findMany({
            where: { churchId: auth.churchId, disabledAt: null, role: { in: ["owner", "admin", "fundraiser", "viewer", "church_admin"] }, id: { not: auth.userId } },
            select: { id: true, email: true },
            orderBy: { email: "asc" },
          })
        : Promise.resolve([]),
    ]);
    let currentScopeLabel = "Entire Organization";
    const effective = viewScope.effective;
    if (effective.kind === "currentUser") currentScopeLabel = "My Activity";
    else if (effective.kind === "user") {
      const target = teamMembers.find((m) => m.id === effective.userId);
      currentScopeLabel = target?.email || "Team Member";
    }
    scopeSelector = (
      <ViewScopeSelector members={teamMembers} currentScopeLabel={currentScopeLabel} isViewingAsOther={viewScope.isViewingAsOther} />
    );
  }

  const isDemoMode = (await cookies()).has("wgc_demo_mode");
  // The organization's own logo/colors, only for orgs with the branded dashboard switched on (validated in the helper).
  const brand = resolveDashboardBrand(church);
  // While viewing as a teammate, the menu shows what that teammate would see, not the viewer's own.
  const navAuth = await resolveViewAsAuth(auth);
  const hasAsk = isAiChatEnabled() && (await hasAskAddon(auth.churchId));
  const navAccess = {
    canViewEvents: hasPermission(navAuth, "canViewEvents"),
    canViewFundraisingCampaigns: hasPermission(navAuth, "canViewFundraisingCampaigns"),
    canTakePayment: navAuth.role !== "viewer",
    canViewFunds: hasPermission(navAuth, "canViewDonors"),
    canViewStudents: church.studentGivingEnabled && canViewStudents(navAuth),
    canViewEmailLogs: (await resolveEmailLogAccess(auth)).canView,
    // Shown to organizations that can buy it too, so they can find it; a partner's organization sees it only if it has it.
    canAskAi: isAiChatEnabled() && hasPermission(navAuth, "canViewDonors") && (hasAsk || !church.partnerId),
    // An organization billed through a partner has no WGC plan or invoices to show.
    // A partner-billed organization has no WGC plan to manage, but needs somewhere to see who pays and to add Ask WGC.
    canViewBillingPlan: !church.partnerId || isAiChatEnabled(),
    // Inside a partner's frame, only the items that partner chose (null = everything).
    embeddedMenu: auth.embedded && church.partnerId ? limitEmbeddedMenuForRole(await loadEmbeddedMenu(church.partnerId), auth.role) : null,
    paymentMode: church.paymentMode,
  };

  // The assistant panel needs the add-on, and follows the same rules as the Ask WGC menu item.
  const showAskPanel = hasAsk && navAccess.canAskAi && (!navAccess.embeddedMenu || navAccess.embeddedMenu.includes("/merchant/ask"));
  const askUser = showAskPanel ? await prisma.user.findUnique({ where: { id: auth.userId }, select: { name: true } }) : null;

  return (
    <PaymentModeProvider paymentMode={church.paymentMode}>
    <div
      className="flex flex-col min-h-screen bg-slate-50"
      style={
        {
          "--brand-primary": brand?.primaryColor ?? undefined,
          "--brand-accent": brand?.accentColor ?? undefined,
          // Height of the pinned "Admin View" banner, so the header and sidebar pin underneath it.
          "--wgc-pinned-top": auth.impersonation ? "3rem" : "0px",
        } as React.CSSProperties
      }
    >
      {brand?.primaryColor && <div aria-hidden="true" style={{ height: 4, backgroundColor: brand.primaryColor }} />}
      {auth.impersonation && <ImpersonationBanner orgName={auth.impersonation.targetChurchName} />}
      <ComplianceBanner status={complianceStatus} />
      {billingGateActive && <BillingGateBanner state={auth.orgAccessState ?? "NO_GATE"} />}
      <div className="flex-grow flex">
        <Sidebar role={navAuth.role ?? undefined} access={navAccess} />
        <div className="flex-grow flex flex-col min-w-0">
          <header className="sticky top-[var(--wgc-pinned-top,0px)] z-40 flex items-center justify-between gap-3 border-b border-slate-200/70 bg-white px-4 py-3 md:px-10">
            <div className="flex min-w-0 items-center gap-2">
              <MobileSidebar role={navAuth.role ?? undefined} access={navAccess} />
              <Link href="/merchant/dashboard" className="flex min-w-0 items-center gap-3 rounded-xl outline-none transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-indigo-400">
                {brand?.logoUrl && !isDemoMode ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={brand.logoUrl} alt={church.name} className="h-9 w-auto max-w-[160px] object-contain" />
                ) : (
                  <span
                    aria-hidden="true"
                    className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-sm font-bold uppercase text-white shadow-sm shadow-indigo-600/30 sm:flex"
                    style={{ backgroundColor: brand?.primaryColor ?? undefined }}
                  >
                    {(isDemoMode ? "Grace Community Church" : church.name).trim().charAt(0)}
                  </span>
                )}
                <div className="min-w-0">
                  <h1 className="truncate text-[15px] font-bold leading-tight text-slate-900" style={{ color: brand?.primaryColor ?? undefined }}>
                    {isDemoMode ? "Grace Community Church" : church.name}
                  </h1>
                  <p className="truncate text-[11px] text-slate-500">Powered by WGC Payments</p>
                </div>
              </Link>
            </div>
            <div className="flex shrink-0 items-center gap-2 md:gap-3">
              {scopeSelector}
              <span className="hidden max-w-[240px] truncate border-l border-slate-200 pl-3 text-sm text-slate-500 lg:inline">
                {isDemoMode ? "admin@gracecommunity.org" : auth.email}
              </span>
              {/* The impersonation banner's own "Exit Merchant View" button
                  is the correct action here, not the merchant logout — it
                  would clear the admin's real wgc_session, which is never
                  the intent while returning from a merchant view. */}
              {!isDemoMode && !auth.impersonation && <LogoutButton embedded={Boolean(auth.embedded)} />}
            </div>
          </header>
          <main className={`wgc-fit flex-grow px-4 sm:px-6 md:px-10 py-8 ${showAskPanel ? "pb-24" : ""}`}>
            <ErrorBoundary>{children}</ErrorBoundary>
          </main>
        </div>
        {showAskPanel && (
          <AskPanel
            owner={`${auth.userId}:${auth.churchId}`}
            orgLevel={auth.role === "owner" || auth.role === "admin"}
            orgName={isDemoMode ? "Grace Community Church" : church.name}
            logoUrl={isDemoMode ? null : brand?.logoUrl}
            firstName={isDemoMode || auth.impersonation ? null : askUser?.name?.trim().split(/\s+/)[0]}
          />
        )}
      </div>
    </div>
    </PaymentModeProvider>
  );
}
