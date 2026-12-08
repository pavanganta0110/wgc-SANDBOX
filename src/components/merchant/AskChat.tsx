"use client";

import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUp, HandCoins, Link2, Mail, SquarePen, Users, X, type LucideIcon } from "lucide-react";
import AskActionCard from "@/components/merchant/AskActionCard";
import { EMPTY_CHAT, askQuestion, clearChat, readChat, subscribeChat } from "@/lib/ai/chatStore";

export type Starter = { icon: "giving" | "donors" | "link" | "email"; title: string; question: string };

const ICONS: Record<Starter["icon"], LucideIcon> = { giving: HandCoins, donors: Users, link: Link2, email: Mail };

const STARTERS: Starter[] = [
  { icon: "giving", title: "Giving", question: "How much came in this month?" },
  { icon: "donors", title: "Donors", question: "Who hasn't given in 90 days?" },
  { icon: "link", title: "Giving link", question: "Create a giving link" },
  { icon: "email", title: "Email", question: "Write an email to our donors" },
];

/** The organization's own brand color when it has one (set by the dashboard layout), WGC indigo otherwise. */
const BRAND = "var(--brand-primary, #4f46e5)";

export default function AskChat({
  owner,
  orgName,
  logoUrl,
  firstName,
  endpoint = "/api/merchant/ask",
  starters = STARTERS,
  disclosure = "The AI provider sees what you type and the names, amounts, dates and statuses needed to answer. Nothing is created until you press the button.",
  checkIn = "Reporting",
  onClose,
  onNavigate,
}: {
  owner: string;
  orgName: string;
  logoUrl?: string | null;
  firstName?: string | null;
  endpoint?: string;
  starters?: Starter[];
  disclosure?: string;
  checkIn?: string;
  /** Given when the chat is the side panel rather than the full page. */
  onClose?: () => void;
  onNavigate?: () => void;
}) {
  const panel = Boolean(onClose);
  const { turns, busy, error, unsent } = useSyncExternalStore(subscribeChat, () => readChat(owner), () => EMPTY_CHAT);
  const [typed, setTyped] = useState<string | null>(null);
  const [model, setModel] = useState<"haiku" | "sonnet">("haiku");
  // Until the user types, the box shows a question that could not be sent.
  const question = typed ?? unsent;
  const messages = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (turns.length === 0) return;
    // The panel scrolls its own message list, leaving the page behind it where it is.
    if (panel && messages.current) messages.current.scrollTop = messages.current.scrollHeight;
    else end.current?.scrollIntoView({ block: "end" });
  }, [turns.length, busy, panel]);

  function ask(text: string) {
    if (!text.trim() || busy) return;
    setTyped(null);
    void askQuestion(endpoint, text, model);
  }

  // The side panel keeps the plain first design; the full page has the organization-branded one.
  if (onClose) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-2xl font-bold text-slate-900">Ask WGC</h2>
          <div className="flex shrink-0 items-center gap-3">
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
            <button type="button" onClick={onClose} aria-label="Close" title="Close" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
        <p className="text-sm text-slate-500">{disclosure}</p>
        <label className="text-xs text-slate-500">
          Model{" "}
          <select value={model} onChange={(e) => setModel(e.target.value as "haiku" | "sonnet")} className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm text-slate-700">
            <option value="haiku">Haiku (faster)</option>
            <option value="sonnet">Sonnet (deeper)</option>
          </select>
        </label>

        <div ref={messages} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto" aria-live="polite">
          {turns.length === 0 && (
            <div className="flex flex-wrap content-start gap-2">
              {starters.map((s) => (
                <button key={s.question} type="button" onClick={() => ask(s.question)} className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 hover:border-indigo-300">
                  {s.question}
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
                <AskActionCard key={j} action={action} turn={i} index={j} onNavigate={onNavigate} />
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
          <button type="submit" disabled={busy || !question.trim()} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
            Ask
          </button>
        </form>
        <p className="text-xs text-slate-400">AI answers can be wrong; check important figures in {checkIn}. Don&apos;t type card, bank or Social Security numbers.</p>
      </div>
    );
  }

  const avatar = (size: string) =>
    logoUrl ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={logoUrl} alt="" className={`${size} shrink-0 rounded-xl border border-slate-200 bg-white object-contain p-0.5`} />
    ) : (
      <span aria-hidden="true" className={`${size} flex shrink-0 items-center justify-center rounded-xl font-bold uppercase text-white`} style={{ backgroundColor: BRAND }}>
        {orgName.trim().charAt(0)}
      </span>
    );

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-11rem)] max-w-3xl flex-col gap-5">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div className="flex min-w-0 items-center gap-3">
          {avatar("h-10 w-10 text-base")}
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold leading-tight text-slate-900">{orgName} Assistant</h1>
            <p className="truncate text-xs text-slate-500">Ask WGC, built into your dashboard</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {turns.length > 0 && (
            <button
              type="button"
              onClick={() => {
                clearChat();
                setTyped(null);
              }}
              aria-label="New chat"
              title="New chat"
              className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <SquarePen className="h-4 w-4" />
              New chat
            </button>
          )}
        </div>
      </div>

      <div ref={messages} className="flex flex-1 flex-col gap-5" aria-live="polite">
        {turns.length === 0 && (
          <div className="my-auto flex flex-col items-center gap-6 py-6 text-center">
            <div>
              <h2 className="text-2xl font-bold text-slate-900">Hi{firstName ? ` ${firstName.charAt(0).toUpperCase()}${firstName.slice(1)}` : ""}, how can I help?</h2>
              <p className="mt-1 text-sm text-slate-500">I can look things up in {orgName}&apos;s records and get things ready for you.</p>
            </div>
            <div className="grid w-full gap-3 sm:grid-cols-2">
              {starters.map((s) => {
                const Icon = ICONS[s.icon];
                return (
                  <button
                    key={s.question}
                    type="button"
                    onClick={() => ask(s.question)}
                    className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left transition hover:border-[color:var(--brand-primary,#818cf8)] hover:shadow-sm"
                  >
                    <Icon className="mt-0.5 h-5 w-5 shrink-0" style={{ color: BRAND }} />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-slate-900">{s.title}</span>
                      <span className="block text-sm text-slate-500">{s.question}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {turns.map((t, i) => (
          <Fragment key={i}>
            {t.role === "user" ? (
              <div className="max-w-[85%] self-end whitespace-pre-wrap rounded-2xl rounded-br-md px-4 py-2.5 text-sm text-white" style={{ backgroundColor: BRAND }}>
                {t.text}
              </div>
            ) : (
              <div className="flex items-start gap-3">
                {avatar("h-8 w-8 text-sm")}
                <div className="flex min-w-0 flex-1 flex-col gap-3">
                  <div className="whitespace-pre-wrap pt-1.5 text-sm leading-relaxed text-slate-800">{t.text}</div>
                  {t.actions?.map((action, j) => (
                    <AskActionCard key={j} action={action} turn={i} index={j} />
                  ))}
                </div>
              </div>
            )}
          </Fragment>
        ))}
        {busy && (
          <div className="flex items-center gap-3 text-sm text-slate-500">
            {avatar("h-8 w-8 text-sm")}
            <span className="animate-pulse">Checking your records...</span>
          </div>
        )}
        <div ref={end} />
      </div>

      <div className="sticky bottom-0 -mb-8 bg-slate-50 pb-4 pt-2">
        {error && (
          <p role="alert" className="mb-2 text-sm text-rose-600">
            {error}
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(question);
          }}
          className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm focus-within:border-[color:var(--brand-primary,#818cf8)]"
        >
          <input
            value={question}
            onChange={(e) => setTyped(e.target.value)}
            maxLength={2000}
            placeholder={`Ask about ${orgName}, or tell me what to do`}
            aria-label="Your question"
            className="w-full bg-transparent px-2 py-2 text-sm text-slate-900 outline-none"
          />
          <div className="flex items-center justify-between gap-3">
            <div role="group" aria-label="Answer style" className="flex gap-1 text-xs">
              {(["haiku", "sonnet"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={model === value}
                  onClick={() => setModel(value)}
                  className={`rounded-lg px-2.5 py-1 font-semibold ${model === value ? "bg-slate-100 text-slate-800" : "text-slate-400 hover:text-slate-600"}`}
                >
                  {value === "haiku" ? "Quick" : "Detailed"}
                </button>
              ))}
            </div>
            <button type="submit" aria-label="Send" disabled={busy || !question.trim()} className="flex h-9 w-9 items-center justify-center rounded-xl text-white disabled:opacity-40" style={{ backgroundColor: BRAND }}>
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
        </form>
        <p className="mt-2 text-center text-[11px] leading-snug text-slate-400">
          {disclosure} AI answers can be wrong; check important figures in {checkIn}. Don&apos;t type card, bank or Social Security numbers.
        </p>
      </div>
    </div>
  );
}
