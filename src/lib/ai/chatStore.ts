import type { ChatAction } from "@/lib/ai/actionTools";
import type { Rating } from "@/lib/ai/rating";
import type { RecordLink } from "@/lib/ai/recordLinks";

/**
 * The Ask WGC conversation, kept outside the page so it is still there after opening a screen and coming back.
 * It lives in memory and in this browser tab only (sessionStorage): nothing is saved on our servers, and it is gone
 * when the tab closes, on sign out, or on "New chat". Requests run here, so a reply or a save that finishes while
 * the user is on another screen is not lost.
 */
export type StoredAction = ChatAction & { status?: "saving" | "done" };
export type StoredTurn = { role: "user" | "assistant"; text: string; actions?: StoredAction[]; suggestions?: string[]; notice?: string; id?: string; links?: RecordLink[]; rating?: Rating };
export type ChatState = { turns: StoredTurn[]; busy: boolean; steps: string[]; error: string | null; unsent: string };

const KEY = "wgc_ask_chat";
const MAX_SAVED = 60;
export const EMPTY_CHAT: ChatState = { turns: [], busy: false, steps: [], error: null, unsent: "" };

let owner: string | null = null;
let state: ChatState = EMPTY_CHAT;
let generation = 0;
let inFlight: AbortController | null = null;
const listeners = new Set<() => void>();

function load(forOwner: string): ChatState {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { owner?: string; turns?: StoredTurn[] } | null;
    if (!saved || saved.owner !== forOwner || !Array.isArray(saved.turns)) return EMPTY_CHAT;
    // A question still waiting when the page was reloaded will never be answered: hand it back to the box.
    const last = saved.turns.at(-1);
    return last?.role === "user" ? { ...EMPTY_CHAT, turns: saved.turns.slice(0, -1), unsent: last.text } : { ...EMPTY_CHAT, turns: saved.turns };
  } catch {
    return EMPTY_CHAT;
  }
}

function set(next: Partial<ChatState>) {
  state = { ...state, ...next };
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ owner, turns: state.turns.slice(-MAX_SAVED) }));
  } catch {
    // Storage full or blocked: the chat still works, it just won't survive a reload.
  }
  listeners.forEach((listener) => listener());
}

export function subscribeChat(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** `forOwner` is the signed-in user and organization, so one account never sees another's chat in the same tab. */
export function readChat(forOwner: string): ChatState {
  if (owner !== forOwner) {
    owner = forOwner;
    generation++;
    state = load(forOwner);
  }
  return state;
}

export function clearChat() {
  inFlight?.abort();
  generation++;
  state = EMPTY_CHAT;
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
  listeners.forEach((listener) => listener());
}

/** The reply, either one JSON object or lines of {step} ending in the answer. */
async function readReply(res: Response, onStep: (label: string) => void): Promise<{ id?: string; answer?: string; actions?: StoredAction[]; suggestions?: string[]; links?: RecordLink[]; notice?: string; error?: string }> {
  if (!res.body || !res.headers?.get("Content-Type")?.includes("ndjson")) return res.json().catch(() => ({}));
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let last = {};
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const data = JSON.parse(line);
      if (data.step) onStep(data.step);
      else last = data;
    }
    if (done) return last;
  }
}

/** Stops waiting. The question goes back into the box; it has already been sent, so it still counts. */
export function stopQuestion() {
  inFlight?.abort();
}

/** Takes the last question back to change it. Not offered once something from its answer has been saved. */
export function canEditLast(turns: StoredTurn[]): number {
  const at = turns.map((t) => t.role).lastIndexOf("user");
  return at >= 0 && !turns.slice(at + 1).some((t) => t.actions?.some((a) => a.status)) ? at : -1;
}

export function editLast() {
  const at = canEditLast(state.turns);
  if (state.busy || at < 0) return;
  set({ turns: state.turns.slice(0, at), unsent: state.turns[at].text, error: null });
}

export async function askQuestion(endpoint: string, text: string, model: string, page?: string) {
  const question = text.trim();
  if (!question || state.busy) return;
  const mine = generation;
  const before = state.turns;
  const turns: StoredTurn[] = [...before, { role: "user", text: question }];
  set({ turns, busy: true, steps: [], error: null, unsent: "" });
  const control = new AbortController();
  inFlight = control;
  try {
    const res = await fetch(endpoint, {
      signal: control.signal,
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
      body: JSON.stringify({ messages: turns.map(({ role, text }) => ({ role, text })), model, page }),
    });
    const data = await readReply(res, (step) => {
      if (mine === generation && state.steps.at(-1) !== step) set({ steps: [...state.steps, step] });
    });
    // A stream that failed, or was cut off, arrives without an answer.
    if (!res.ok || !data.answer) throw new Error(data.error || "Something went wrong. Try again.");
    if (mine === generation) set({ turns: [...state.turns, { role: "assistant", text: data.answer, actions: data.actions, suggestions: data.suggestions, notice: data.notice, id: data.id, links: data.links }], busy: false, steps: [] });
  } catch (err) {
    // Drop the unanswered question from the history and put it back in the box.
    if (mine === generation) set({ turns: before, busy: false, steps: [], unsent: question, error: control.signal.aborted ? null : err instanceof Error ? err.message : "Something went wrong. Try again." });
  }
}

/** Saves a prepared item once. The card remembers it was pressed, so coming back cannot create it twice. */
export async function confirmAction(turn: number, index: number) {
  const action = state.turns[turn]?.actions?.[index];
  if (!action || action.kind !== "create" || action.status) return;
  const mine = generation;
  const mark = (status?: "saving" | "done") =>
    set({ turns: state.turns.map((t, i) => (i === turn ? { ...t, actions: t.actions?.map((a, j) => (j === index ? { ...a, status } : a)) } : t)) });
  mark("saving");
  try {
    const res = await fetch(action.endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action.body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Couldn't save. Try again.");
    if (mine !== generation) return;
    mark("done");
    set({ turns: [...state.turns, { role: "assistant", text: `Done: ${action.title.toLowerCase()} saved.` }] });
  } catch (err) {
    if (mine !== generation) return;
    mark(undefined);
    throw err;
  }
}

/** Marks an answer helpful or not. Shown at once; taken back if it could not be saved. */
export async function rateTurn(turn: number, rating: Rating) {
  const target = state.turns[turn];
  if (!target?.id || target.rating === rating) return;
  const mine = generation;
  const mark = (value?: Rating) => set({ turns: state.turns.map((t) => (t.id === target.id ? { ...t, rating: value } : t)) });
  mark(rating);
  const saved = await fetch("/api/merchant/ask/rating", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: target.id, rating }) })
    .then((res) => res.ok)
    .catch(() => false);
  if (!saved && mine === generation) mark(target.rating);
}
