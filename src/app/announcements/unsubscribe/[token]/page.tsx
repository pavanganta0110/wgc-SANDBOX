import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import AnnouncementUnsubscribeButton from "@/components/announcements/AnnouncementUnsubscribeButton";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false, follow: false } };

export default async function AnnouncementUnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const valid =
    /^[a-f0-9]{32}$/i.test(token) &&
    Boolean(
      (await prisma.announcementRecipient.findUnique({ where: { token }, select: { id: true } })) ??
        (await prisma.emailSequenceEnrollment.findUnique({ where: { token }, select: { id: true } }))
    );
  return (
    <div className="min-h-screen py-12 px-4 bg-slate-50">
      <div className="max-w-md mx-auto bg-white rounded-2xl shadow-sm border border-slate-100 p-8 text-center">
        {valid ? (
          <AnnouncementUnsubscribeButton token={token} />
        ) : (
          <>
            <h1 className="text-lg font-bold text-slate-900 mb-2">This link isn&apos;t valid</h1>
            <p className="text-sm text-slate-500">The unsubscribe link may have been copied incorrectly. Reply to one of our emails and we&apos;ll remove you.</p>
          </>
        )}
      </div>
    </div>
  );
}
