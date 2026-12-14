import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getAdminSession } from "@/lib/auth/session";
import CampaignEditor from "@/components/announcements/CampaignEditor";
import CampaignProgress from "@/components/announcements/CampaignProgress";
import { AUDIENCES } from "@/lib/announcements/audiences";
import { STOP_RULES } from "@/lib/announcements/sequences";

export const dynamic = "force-dynamic";

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  const { id } = await params;
  const s = await prisma.emailSequence.findUnique({ where: { id }, include: { steps: { orderBy: { position: "asc" } } } });
  if (!s) notFound();
  return (
    <div className="max-w-5xl mx-auto">
      <Link href="/admin/email-campaigns" className="text-sm font-semibold text-blue-700 hover:underline">← All campaigns</Link>
      {s.status === "DRAFT" ? (
        <CampaignEditor
          id={s.id}
          initial={{ name: s.name, audience: s.audience, stopWhen: s.stopWhen, steps: s.steps.map((x) => ({ delayDays: x.delayDays, subject: x.subject, bodyText: x.bodyText })) }}
          audiences={Object.entries(AUDIENCES).map(([value, label]) => ({ value, label }))}
          stopRules={Object.entries(STOP_RULES).map(([value, label]) => ({ value, label }))}
          adminEmail={session.email}
          canStart={session.role === "wgc_super_admin"}
        />
      ) : (
        <CampaignProgress id={s.id} name={s.name} status={s.status} canManage={session.role === "wgc_super_admin"} stopWhen={STOP_RULES[s.stopWhen as keyof typeof STOP_RULES] ?? s.stopWhen} />
      )}
    </div>
  );
}
