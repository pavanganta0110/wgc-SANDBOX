"use client";

import { Fragment, useState } from "react";
import AskActionCard from "@/components/merchant/AskActionCard";
import type { ChatAction } from "@/lib/ai/actionTools";

interface Turn {
  role: "user" | "assistant";
  text: string;
  actions?: ChatAction[];
}

const SUGGESTIONS = ["How much came in this month?", "Who hasn't given in 90 days?", "Create a giving link", "Write an email to our donors"];

const INTRO = "Sandbox test. The AI provider sees what you type and the names, amounts, dates and statuses needed to answer. Nothing is saved until you press the button.";

export default function AskChat({
  endpoint = "/api/merchant/ask",
  suggestions = SUGGESTIONS,
  intro = INTRO,
  checkIn = "Reporting",
}: {
  endpoint?: string;
  suggestions?: string[];
  intro?: string;
  checkIn?: string;
} = {}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [model, setModel] = useState<"haiku" | "sonnet">("haiku");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ask(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    const next: Turn[] = [...turns, { role: "user", text: q }];
    setTurns(next);
    setQuestion("");
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next.map(({ role, text }) => ({ role, text })), model }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
      setTurns([...next, { role: "assistant", text: data.answer, actions: data.actions }]);
    } catch (err) {
      // Drop the unanswered question from the history and put it back in the box.
      setTurns(turns);
      setQuestion(q);
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Ask WGC</h1>
          <p className="mt-1 text-sm text-slate-500">
            {intro}
          </p>
        </div>
        <label className="text-xs text-slate-500">
          Model{" "}
          <select
            value={model}
            onChange={(e) => setModel(e.target.value as "haiku" | "sonnet")}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm text-slate-700"
          >
            <option value="haiku">Haiku (faster)</option>
            <option value="sonnet">Sonnet (deeper)</option>
          </select>
        </label>
      </div>

      <div className="flex flex-col gap-3" aria-live="polite">
        {turns.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => ask(s)}
                className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 hover:border-indigo-300"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        {turns.map((t, i) => (
          <Fragment key={i}>
          <div
            className={
              t.role === "user"
                ? "max-w-[85%] self-end whitespace-pre-wrap rounded-2xl bg-indigo-600 px-4 py-2.5 text-sm text-white"
                : "max-w-[85%] self-start whitespace-pre-wrap rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-800"
            }
          >
            {t.text}
          </div>
          {t.actions?.map((action, j) => (
            <AskActionCard key={j} action={action} onDone={(message) => setTurns((all) => [...all, { role: "assistant", text: message }])} />
          ))}
          </Fragment>
        ))}
        {busy && <p className="text-sm text-slate-400">Checking your records...</p>}
      </div>

      {error && (
        <p role="alert" className="text-sm text-rose-600">
          {error}
        </p>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
        className="flex gap-2"
      >
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={2000}
          placeholder="Ask a question or tell me what to do"
          aria-label="Your question"
          className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm"
        />
        <button
          type="submit"
          disabled={busy || !question.trim()}
          className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          Ask
        </button>
      </form>
      <p className="text-xs text-slate-400">AI answers can be wrong; check important figures in {checkIn}. Don&apos;t type card, bank or Social Security numbers.</p>
    </div>
  );
}
