"use client";

import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { clearChat } from "@/lib/ai/chatStore";

export default function LogoutButton({ embedded = false }: { embedded?: boolean }) {
  const router = useRouter();

  const handleLogout = async () => {
    await fetch("/api/merchant/logout", { method: "POST" });
    clearChat();
    // Inside a partner's frame, signing out lands on a signed-out screen in the frame. The normal WGC
    // sign-in page is not for these people: they open WGC again from the partner's own screen.
    router.push(embedded ? "/partner-embed/ended?signedOut=1" : "/merchant/login");
    router.refresh();
  };

  return (
    <button
      onClick={handleLogout}
      title="Log out"
      className="flex items-center gap-2 whitespace-nowrap rounded-xl border border-slate-200 px-2.5 py-2 text-sm font-semibold text-slate-600 outline-none transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-indigo-400 sm:px-3.5"
    >
      <LogOut className="w-4 h-4" />
      <span className="sr-only sm:not-sr-only">Log out</span>
    </button>
  );
}
