import { notFound, redirect } from "next/navigation";
import AskChat from "@/components/merchant/AskChat";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { hasPermission } from "@/lib/auth/permissions";
import { isAuthError } from "@/lib/auth/errors";
import { isAiChatEnabled } from "@/lib/ai/chat";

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
  return <AskChat owner={`${auth.userId}:${auth.churchId}`} />;
}
