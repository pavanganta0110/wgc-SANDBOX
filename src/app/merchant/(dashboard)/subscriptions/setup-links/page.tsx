import PageHeader from "@/components/merchant/reporting/ui/PageHeader";
import EmptyState from "@/components/merchant/reporting/ui/EmptyState";
import { getSession } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { isAuthError } from "@/lib/auth/errors";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { resolveViewAsAuth } from "@/lib/auth/viewAsAccess";
import { resolveScopedUserId } from "@/lib/auth/scopes";
import { getSubscriptionPermissions } from "@/lib/subscriptions/subscriptionPermissions";
import { prisma } from "@/lib/prisma";
import { Send } from "lucide-react";
import { formatCents } from "@/lib/format";
import { formatDateTimeCDT as formatDateTime } from "@/lib/formatDateTimeCDT";
import StateBadge from "@/components/merchant/StateBadge";
import { frequencyLabel } from "@/lib/subscriptions/subscriptionStatus";
import SetupLinkRowActions from "@/components/merchant/SetupLinkRowActions";
import { getPaymentWording } from "@/lib/settings/paymentWording";

export default async function SetupLinksPage() {
  const { pw } = await getPaymentWording();
  let auth;
  try {
    auth = await requireMerchantSession(true);
  } catch (err) {
    if (isAuthError(err)) redirect("/merchant/login");
    throw err;
  }
  const viewAuth = await resolveViewAsAuth(auth);
  if (!getSubscriptionPermissions(viewAuth.impersonation ? "owner" : viewAuth.rawRole).canView) redirect("/merchant/dashboard");
  const ownerId = resolveScopedUserId(auth, await resolveViewScope(auth));

  const links = await prisma.subscriptionSetupLink.findMany({
    where: { churchId: auth.churchId, ...(ownerId ? { createdByUserId: ownerId } : {}) },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return (
    <div>
      <div className="mb-6">
        <PageHeader
          parent={{ label: "Subscriptions", href: "/merchant/subscriptions" }}
          current="Setup Links"
          title="Setup Links"
          subtitle={pw("Secure setup links sent to donors, and whether each one was used.")}
        />
      </div>

      <div className="wgc-card overflow-x-auto">
        {links.length === 0 ? (
          <EmptyState icon={<Send className="h-5 w-5" />} title="No setup links" body={pw("Secure setup links sent to donors will appear here.")} />
        ) : (
          <table className="wgc-table min-w-[1000px]">
            <thead>
              <tr>
                <th>{pw("Donor")}</th>
                <th className="text-right">Amount</th>
                <th>Frequency</th>
                <th>Status</th>
                <th>Sent</th>
                <th>Expires</th>
                <th className="w-40" />
              </tr>
            </thead>
            <tbody>
              {links.map((l) => (
                <tr key={l.id}>
                  <td>
                    <p className="font-semibold text-slate-800">{[l.donorFirstName, l.donorLastName].filter(Boolean).join(" ") || "—"}</p>
                    <p className="text-xs text-slate-400">{l.donorEmail}</p>
                  </td>
                  <td className="text-right font-semibold text-slate-900">{formatCents(l.amountCents)}</td>
                  <td className="text-slate-600">{frequencyLabel(l.billingInterval)}</td>
                  <td><StateBadge state={l.status} /></td>
                  <td className="text-slate-600 whitespace-nowrap">{l.sentAt ? formatDateTime(l.sentAt) : "—"}</td>
                  <td className="text-slate-600 whitespace-nowrap">{formatDateTime(l.expiresAt)}</td>
                  <td>
                    <SetupLinkRowActions linkId={l.id} status={l.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
