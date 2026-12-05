/** Link-shaped versions of the Reporting header buttons (see controls.tsx for real buttons). */
const BASE = "inline-flex h-10 items-center gap-2 rounded-xl text-sm font-semibold shadow-sm outline-none transition focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 motion-reduce:transition-none";

export const PRIMARY_BUTTON = `${BASE} bg-indigo-600 px-4 text-white hover:bg-indigo-700`;
export const SECONDARY_BUTTON = `${BASE} border border-slate-200 bg-white px-3.5 text-slate-700 hover:border-slate-300 hover:bg-slate-50`;
