import { cn } from "@/lib/utils";

/** Look shared by the desktop sidebar and the mobile drawer. Same design as the WGC admin menu (AdminSidebar). */
export const NAV_SECTION_LABEL = "px-4 pt-4 pb-1.5 text-[10px] font-bold uppercase tracking-widest text-slate-400";

export const navRow = (active: boolean) =>
  cn(
    "flex w-full items-center gap-3 rounded-xl border-l-2 py-2.5 pl-[14px] pr-4 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-indigo-400",
    active ? "border-wgc-gold-500 bg-slate-100 text-wgc-navy-950" : "border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900"
  );

export const navIconTile = () => "flex shrink-0 items-center justify-center";

export const NAV_CHILD_LIST = "ml-4 mt-1 space-y-1 border-l border-slate-100 pl-4";

export const navChild = (active: boolean) =>
  cn(
    "block rounded-lg text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-indigo-400",
    active ? "font-bold text-wgc-navy-950" : "text-slate-500 hover:text-slate-900"
  );
