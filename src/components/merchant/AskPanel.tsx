"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { MessageSquare } from "lucide-react";
import AskChat from "@/components/merchant/AskChat";

/**
 * The assistant beside every dashboard screen. It shares its conversation with the Ask WGC page. On wide screens it
 * sits next to the page; on smaller ones it lies over it. It stays below dialogs and drawers so it never covers them.
 */
export default function AskPanel(props: { owner: string; orgName: string; logoUrl?: string | null; firstName?: string | null; orgLevel?: boolean }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(false);

  // ⌘K (Ctrl+K on Windows) opens or closes the assistant from any screen.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      if (pathname === "/merchant/ask") {
        document.querySelector<HTMLInputElement>("[data-ask-input]")?.focus();
        return;
      }
      setFocus(true);
      setOpen((was) => !was);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pathname]);

  if (pathname === "/merchant/ask") return null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setFocus(false);
          setOpen(true);
        }}
        title="Ask WGC (⌘K or Ctrl+K)"
        className="fixed bottom-4 right-4 z-[45] flex items-center gap-2 rounded-full bg-[color:var(--brand-primary,#4f46e5)] px-4 py-3 text-sm font-semibold text-white shadow-lg print:hidden"
      >
        <MessageSquare className="h-4 w-4" />
        Ask WGC
      </button>
    );
  }

  return (
    <aside
      aria-label="Ask WGC"
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
      className="fixed inset-y-0 right-0 z-[45] flex w-full flex-col border-l border-slate-200 bg-slate-50 shadow-xl sm:w-96 xl:sticky xl:top-[var(--wgc-pinned-top,0px)] xl:z-auto xl:h-[calc(100dvh-var(--wgc-pinned-top,0px))] xl:shrink-0 xl:shadow-none print:hidden"
    >
      <AskChat
        {...props}
        autoFocus={focus}
        onClose={() => setOpen(false)}
        // On a phone the panel covers the page, so opening a screen from it closes it.
        onNavigate={() => {
          if (window.innerWidth < 640) setOpen(false);
        }}
      />
    </aside>
  );
}
