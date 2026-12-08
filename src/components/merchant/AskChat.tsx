"use client";

import { Fragment, useState, useSyncExternalStore } from "react";
import AskActionCard from "@/components/merchant/AskActionCard";
import { EMPTY_CHAT, askQuestion, clearChat, readChat, subscribeChat } from "@/lib/ai/chatStore";

const SUGGESTIONS = ["How much came in this month?", "Who hasn't given in 90 days?", "Create a giving link", "Write an email to our donors"];

const INTRO = "Sandbox test. The AI provider sees what you type and the names, amounts, dates and statuses needed to answer. Nothing is saved until you press the button.";

export default function AskChat({
  owner,
  endpoint = "/api/merchant/ask",
  suggestions = SUGGESTIONS,
  intro = INTRO,
  checkIn = "Reporting",
}: {
  owner: string;
  endpoint?: string;
  suggestions?: string[];
  intro?: string;
  checkIn?: string;
}) {
  const { turns, busy, error, unsent } = useSyncExternalStore(subscribeChat, () => readChat(owner), () => EMPTY_CHAT);
  const [typed, setTyped] = useState<string | null>(null);
  const [model, setModel] = useState<"haiku" | "sonnet">("haiku");
  // Until the user types, the box shows a question that could not be sent.
  const question = typed ?? unsent;

  function ask(text: string) {
    if (!text.trim() || busy) return;
    setTyped(null);
    void askQuestion(endpoint, text, model);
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
        <div className="flex items-center gap-3">
          {turns.length > 0 && (
            <button
              type="button"
              onClick={() => {
                clearChat();
                setTyped(null);
              }}
              className="text-sm font-semibold text-indigo-700"
            >
              New chat
            </button>
          )}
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
            <AskActionCard key={j} action={action} turn={i} index={j} />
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
          onChange={(e) => setTyped(e.target.value)}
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
