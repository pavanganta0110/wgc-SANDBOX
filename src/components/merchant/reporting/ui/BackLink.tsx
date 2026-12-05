import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

/** "Back to the list" link at the top of a record page. */
export default function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="mb-4 inline-flex items-center gap-1.5 rounded text-sm font-semibold text-slate-500 outline-none hover:text-indigo-700 focus-visible:ring-2 focus-visible:ring-indigo-500"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden />
      {children}
    </Link>
  );
}
