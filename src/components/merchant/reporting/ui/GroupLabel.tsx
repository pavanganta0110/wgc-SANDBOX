import type { ReactNode } from "react";

/** Small uppercase heading above a group of tiles or cards. */
export default function GroupLabel({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div className="mb-3 flex items-baseline gap-2">
      <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">{children}</h4>
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </div>
  );
}
