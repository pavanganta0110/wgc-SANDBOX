import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getAdminSession } from "@/lib/auth/session";
import AnnouncementEditor from "@/components/announcements/AnnouncementEditor";
import AnnouncementProgress from "@/components/announcements/AnnouncementProgress";
import { AUDIENCES } from "@/lib/announcements/audiences";

export const dynamic = "force-dynamic";

export default async function AnnouncementPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  const { id } = await params;
  const a = await prisma.announcement.findUnique({ where: { id } });
  if (!a) notFound();

  return (
    <div className="max-w-5xl mx-auto">
      <Link href="/admin/announcements" className="text-sm font-semibold text-blue-700 hover:underline">← All announcements</Link>
      {a.status === "DRAFT" ? (
        <AnnouncementEditor
          id={a.id}
          initial={{ subject: a.subject, bodyText: a.bodyText, audience: a.audience }}
          audiences={Object.entries(AUDIENCES).map(([value, label]) => ({ value, label }))}
          adminEmail={session.email}
          canSend={session.role === "wgc_super_admin"}
        />
      ) : (
        <AnnouncementProgress id={a.id} subject={a.subject} status={a.status} />
      )}
    </div>
  );
}
