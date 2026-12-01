import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { CheckCircle, Clock, FileWarning, XCircle } from "lucide-react";
import { prisma } from "@/lib/prisma";
import StartOnboardingForm from "@/app/start/StartOnboardingForm";
import AutoRefresh from "./AutoRefresh";
import EmbedPasscodeSignIn from "./EmbedPasscodeSignIn";
import EmbedEmailCodeSignIn from "./EmbedEmailCodeSignIn";
import ApplicationSummary from "./ApplicationSummary";
import { getEmbedSignInMode } from "@/lib/partners/embedEntry";
import { verifyPartnerEmbedLinkToken } from "@/lib/partners/embedLink";
import { ensureOnboardingCode } from "@/lib/partners/onboardingCode";
import { findReferenceMismatch } from "@/lib/partners/referenceMismatch";
import { findOrganizationForEmail, loadPartnerEmbedState } from "@/lib/partners/loadEmbedState";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function Panel({ icon, tone, title, children }: { icon: ReactNode; tone: string; title: string; children: ReactNode }) {
  return (
    <main className="max-w-xl w-full mx-auto px-6 py-16 flex flex-col items-center text-center">
      <div className={`w-16 h-16 rounded-full flex items-center justify-center mb-6 ${tone}`}>{icon}</div>
      <h1 className="text-2xl font-bold text-slate-900 mb-3">{title}</h1>
      <div className="text-slate-600 space-y-3">{children}</div>
    </main>
  );
}

/**
 * The one page a partner shows in its frame for an organization. It follows the organization:
 * the application form, "submitted", what more WGC needs, "approved, setting up" and finally
 * the organization's dashboard. Needs a signed link from POST /api/v1/partner/embed-links;
 * without a valid one it shows nothing about anyone.
 */
export default async function PartnerEmbedPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const link = typeof params.link === "string" ? params.link : "";
  const payload = verifyPartnerEmbedLinkToken(link);

  if (!payload) {
    return (
      <Panel icon={<Clock className="w-8 h-8" />} tone="bg-slate-100 text-slate-600" title="This page has expired">
        <p>Close it and open it again from where you came.</p>
      </Panel>
    );
  }

  const partner = await prisma.partner.findUnique({ where: { id: payload.partnerId }, select: { status: true } });
  if (!partner || partner.status !== "ACTIVE") {
    return (
      <Panel icon={<XCircle className="w-8 h-8" />} tone="bg-red-50 text-red-600" title="Not available">
        <p>This page is not available right now.</p>
      </Panel>
    );
  }

  // The Giving Hub sign-in link names only the partner: nobody's organization, application or location is looked at.
  if (payload.signInOnly) {
    return (await getEmbedSignInMode(payload.partnerId)) === "EMAIL_CODE" ? (
      <EmbedEmailCodeSignIn link={link} />
    ) : (
      <Panel icon={<XCircle className="w-8 h-8" />} tone="bg-red-50 text-red-600" title="Not available">
        <p>This page is not available right now.</p>
      </Panel>
    );
  }

  const signInMode = await getEmbedSignInMode(payload.partnerId);
  // Email-code partners: the page follows the person. Someone already on one of this partner's organizations sees
  // that organization, whichever CRM account they opened it from. Everyone else follows the CRM account.
  const state = (signInMode === "EMAIL_CODE" ? await findOrganizationForEmail(payload.partnerId, payload.email) : null) ?? (await loadPartnerEmbedState(payload.partnerId, payload.reference, payload.email ?? payload.prefill.contactEmail));
  const passcodeMode = signInMode === "PASSCODE";
  const here = `/partner-embed?link=${encodeURIComponent(link)}`;

  const isMember = payload.role === "member";

  switch (state.kind) {
    case "form": {
      // Email-code partners: the location may not be tied to an organization (sub-accounts are not always
      // linked), so someone who already has one signs in with their email. Starting a new application is the
      // other choice on that screen.
      if (signInMode === "EMAIL_CODE" && params.apply !== "1") return <EmbedEmailCodeSignIn link={link} applyHref={`${here}&apply=1`} />;
      // Only the organization's administrator starts the application.
      if (isMember) {
        return (
          <Panel icon={<Clock className="w-8 h-8" />} tone="bg-slate-100 text-slate-600" title="Your organization hasn't started yet">
            <p>Your organization hasn&apos;t set up WGC Payments yet. Ask your administrator to start it, then come back here.</p>
          </Panel>
        );
      }
      // An old link, or a partner that changed its id for this organization: don't start a second application.
      const mismatch = await findReferenceMismatch(payload.partnerId, payload.reference, {
        emails: [payload.prefill.contactEmail, payload.email],
        organizationName: payload.prefill.organizationName,
      });
      if (mismatch) {
        return (
          <Panel icon={<FileWarning className="w-8 h-8" />} tone="bg-amber-50 text-amber-600" title="This organization is already set up">
            <p>It was registered under a different reference, so this page can&apos;t open it. Please contact the team that gave you this page so they can fix the link.</p>
          </Panel>
        );
      }
      return (
        <StartOnboardingForm
          embed
          partnerCode={await ensureOnboardingCode(payload.partnerId)}
          partnerReference={payload.reference}
          prefill={payload.prefill}
          afterSubmitPath={here}
          requirePasscode={passcodeMode}
        />
      );
    }

    case "pending":
      return (
        <Panel icon={<CheckCircle className="w-8 h-8" />} tone="bg-green-50 text-green-600" title={state.stage === "submitted" ? "Application submitted" : "Application under review"}>
          <p>Thank you. {state.organizationName} is being reviewed. Reviews are completed within 48 hours, often quicker.</p>
          <p>This page updates by itself when there is news. You can close it and come back.</p>
          {!isMember && <ApplicationSummary sections={state.summary} />}
          <AutoRefresh />
        </Panel>
      );

    case "information_required":
      if (isMember) {
        return (
          <Panel icon={<FileWarning className="w-8 h-8" />} tone="bg-amber-50 text-amber-600" title="More information needed">
            <p>Your organization&apos;s application needs more information. Ask your administrator to add it.</p>
            <AutoRefresh />
          </Panel>
        );
      }
      return (
        <Panel icon={<FileWarning className="w-8 h-8" />} tone="bg-amber-50 text-amber-600" title="More information needed">
          <p>To finish reviewing {state.organizationName}, Finix needs the following:</p>
          {state.finixRequests.length > 0 ? (
            <ul className="text-left list-disc pl-6 space-y-2">
              {state.finixRequests.map((r) => (
                <li key={`${r.kind}-${r.title}-${r.note ?? ""}`}>
                  <strong>{r.title}</strong>
                  {r.note ? <span className="block text-sm text-slate-500">{r.note}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            state.items.length > 0 && (
              <ul className="text-left list-disc pl-6 space-y-1">
                {state.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )
          )}
          <p className="text-sm">What you add goes directly to Finix, who reviews it. You will see the result here.</p>
          <a
            href={`/partner-embed/update?link=${encodeURIComponent(link)}`}
            className="inline-block mt-4 metallic-gold px-8 py-3 text-sm font-bold rounded-xl shadow-lg text-slate-900"
          >
            Add the information
          </a>
          <ApplicationSummary sections={state.summary} />
          <AutoRefresh />
        </Panel>
      );

    case "setting_up":
      return (
        <Panel icon={<CheckCircle className="w-8 h-8" />} tone="bg-green-50 text-green-600" title="Approved">
          <p>{state.organizationName} is approved. We are setting up your account. This takes a moment.</p>
          <AutoRefresh seconds={10} />
        </Panel>
      );

    case "rejected":
      return (
        <Panel icon={<XCircle className="w-8 h-8" />} tone="bg-red-50 text-red-600" title="Application not approved">
          <p>We could not approve {state.organizationName}. Please contact support to talk about next steps.</p>
        </Panel>
      );

    case "failed":
      return (
        <Panel icon={<XCircle className="w-8 h-8" />} tone="bg-red-50 text-red-600" title="Application could not be completed">
          <p>Something went wrong while setting up {state.organizationName}. Please contact support.</p>
        </Panel>
      );

    case "ready":
      // A partner whose product has one shared login: each person signs in with their own email and passcode.
      if (passcodeMode) return <EmbedPasscodeSignIn link={link} />;
      // Also one shared login, but the person gets a one-time code by email. This page is the onboarding one:
      // once the organization is approved it says so and sends people to Giving Hub, where they sign in.
      if (signInMode === "EMAIL_CODE") {
        const signInCode = await ensureOnboardingCode(payload.partnerId);
        return (
          <Panel icon={<CheckCircle className="w-8 h-8" />} tone="bg-green-50 text-green-600" title="Approved">
            <p>{state.organizationName} is approved and ready to take payments.</p>
            <p>To open your merchant account, go to <strong>Giving Hub</strong> in the menu on the left and sign in with your email. We will email you a code.</p>
            <p className="text-sm">
              Can&apos;t find it?{" "}
              <a href={`/partner-embed/sign-in?code=${encodeURIComponent(signInCode)}`} className="underline">
                Sign in here
              </a>
            </p>
          </Panel>
        );
      }
      // Opening the dashboard starts the session, which a page can't do, so a route does and comes back here if it can't.
      if (!params.problem) redirect(`/partner-embed/enter?link=${encodeURIComponent(link)}`);
      if (params.problem === "used") {
        return (
          <Panel icon={<Clock className="w-8 h-8" />} tone="bg-amber-50 text-amber-600" title="This link was already used">
            <p>For your security each link opens WGC Payments once. Close this and open WGC Payments again from where you came.</p>
          </Panel>
        );
      }
      return (
        <Panel icon={<XCircle className="w-8 h-8" />} tone="bg-amber-50 text-amber-600" title="You don't have access yet">
          <p>Your organization is set up, but your email has not been added. Ask your organization's administrator to add you under Team, using the same email you use here. Then open this page again.</p>
        </Panel>
      );
  }
}
