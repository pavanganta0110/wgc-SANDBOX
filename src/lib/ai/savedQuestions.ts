/** Questions a user starred. Kept in this browser only, separately for each user and organization. */
const MAX = 10;
const NONE: string[] = [];
const cache = new Map<string, string[]>();
const listeners = new Set<() => void>();
const key = (owner: string) => `wgc_ask_saved:${owner}`;

export function readSaved(owner: string): string[] {
  let list = cache.get(owner);
  if (!list) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key(owner)) ?? "[]");
      list = Array.isArray(parsed) ? parsed.filter((q): q is string => typeof q === "string").slice(0, MAX) : NONE;
    } catch {
      list = NONE;
    }
    cache.set(owner, list);
  }
  return list;
}

export function toggleSaved(owner: string, question: string) {
  const list = readSaved(owner);
  const next = list.includes(question) ? list.filter((q) => q !== question) : [question, ...list].slice(0, MAX);
  cache.set(owner, next);
  try {
    localStorage.setItem(key(owner), JSON.stringify(next));
  } catch {}
  listeners.forEach((listener) => listener());
}

export function subscribeSaved(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const NO_SAVED = NONE;
