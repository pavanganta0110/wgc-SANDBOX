import { XCircle } from "lucide-react";
import EmbedEmailCodeSignIn from "../EmbedEmailCodeSignIn";
import { createPartnerEmbedLinkToken } from "@/lib/partners/embedLink";
import { resolvePartnerByOnboardingCode } from "@/lib/partners/onboardingCode";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in | WGC Payments" };

/**
 * The Giving Hub menu link for a partner's CRM: a plain sign-in page that needs no location and no organization.
 * The person types their email and gets a code, and only someone already added to one of the partner's
 * organizations does. The link carries the partner's public onboarding code, which only says whose page this
 * is; it opens nothing by itself. Each load makes a fresh one-time link for the sign-in to spend.
 */
export default async function PartnerSignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const partner = await resolvePartnerByOnboardingCode(typeof params.code === "string" ? params.code : "");

  if (!partner || partner.embedSignInMode !== "EMAIL_CODE") {
    return (
      <main className="max-w-xl w-full mx-auto px-6 py-16 flex flex-col items-center text-center">
        <div className="w-16 h-16 rounded-full flex items-center justify-center mb-6 bg-red-50 text-red-600">
          <XCircle className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-bold text-slate-900 mb-3">Not available</h1>
        <p className="text-slate-600">This page is not available right now.</p>
      </main>
    );
  }

  const { token } = createPartnerEmbedLinkToken({ partnerId: partner.id, reference: "sign-in", email: null, prefill: {}, signInOnly: true });
  return <EmbedEmailCodeSignIn link={token} reloadOnExpire />;
}
