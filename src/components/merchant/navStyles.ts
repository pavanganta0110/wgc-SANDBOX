import { cn } from "@/lib/utils";

/** Look shared by the desktop sidebar and the mobile drawer. */
export const NAV_SECTION_LABEL = "px-3 pt-5 pb-2 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400";

export const navRow = (active: boolean) =>
  cn(
    "group flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-indigo-400",
    active ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100/70 hover:text-slate-900"
  );

export const navIconTile = (active: boolean) =>
  cn(
    "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors",
    active ? "bg-indigo-600 text-white shadow-sm shadow-indigo-600/30" : "bg-slate-100/80 text-slate-500 group-hover:bg-white group-hover:text-indigo-600"
  );

export const NAV_CHILD_LIST = "ml-6 mt-1 space-y-0.5 border-l border-slate-200/80 pl-3";

export const navChild = (active: boolean) =>
  cn(
    "block rounded-lg px-3 text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-indigo-400",
    active ? "bg-indigo-50 font-semibold text-indigo-700" : "font-medium text-slate-500 hover:bg-slate-100/70 hover:text-slate-900"
  );
