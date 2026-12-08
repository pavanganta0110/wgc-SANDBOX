import { notFound, redirect } from "next/navigation";
import AskChat from "@/components/merchant/AskChat";
import { isAiChatEnabled } from "@/lib/ai/chat";
import { getAdminSession } from "@/lib/auth/session";

export default async function AdminAskPage() {
  const admin = await getAdminSession();
  if (!admin) redirect("/admin/login");
  if (!isAiChatEnabled()) notFound();
  return (
    <AskChat
      owner={`admin:${admin.userId}`}
      endpoint="/api/admin/ask"
      orgName="WGC"
      firstName={admin.name?.trim().split(/\s+/)[0]}
      starters={[
        { icon: "giving", title: "Last month", question: "How many transactions did we do last month?" },
        { icon: "giving", title: "This month", question: "How many this month?" },
        { icon: "donors", title: "Top organization", question: "Which organization did the most this month?" },
        { icon: "giving", title: "Trend", question: "Show the last 12 months" },
      ]}
      disclosure="Ask about processing across all organizations. The AI provider sees what you type, organization names and totals, never donor data."
      checkIn="the Dashboard"
    />
  );
}
