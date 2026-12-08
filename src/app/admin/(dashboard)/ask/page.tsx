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
      suggestions={["How many transactions did we do last month?", "How many this month?", "Which organization did the most this month?", "Show the last 12 months"]}
      intro="Sandbox test. Ask about processing across all organizations. The AI provider sees what you type, organization names and totals, never donor data."
      checkIn="the Dashboard"
    />
  );
}
