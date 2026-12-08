"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUp, Link2, Mic, Square, User } from "lucide-react";
import type { Mention } from "@/lib/ai/mentions";

const BRAND = "var(--brand-primary, #4f46e5)";
const VOICE_OK = "wgc_ask_voice_ok";

type Recognition = {
  interimResults: boolean;
  continuous: boolean;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

function speech(): (new () => Recognition) | null {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const never = () => () => {};

/** "@" and what follows it, up to the cursor. */
export function mentionAt(text: string, cursor: number): { start: number; query: string } | null {
  const before = text.slice(0, cursor);
  const match = before.match(/(?:^|\s)@([^@\n]{0,40})$/);
  return match ? { start: before.length - match[1].length - 1, query: match[1] } : null;
}

/** The typing box: answer style, "@" names, microphone, and send or stop. */
export default function AskComposer({
  value,
  onChange,
  onSend,
  onStop,
  busy,
  model,
  onModel,
  placeholder,
  assist,
  autoFocus,
}: {
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  busy: boolean;
  model: "haiku" | "sonnet";
  onModel: (model: "haiku" | "sonnet") => void;
  placeholder: string;
  /** The organization's assistant offers "@" names and voice. */
  assist: boolean;
  autoFocus?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const recognition = useRef<Recognition | null>(null);
  const [cursor, setCursor] = useState(0);
  const [found, setFound] = useState<{ query: string; items: Mention[] }>({ query: "", items: [] });
  const [picked, setPicked] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const [asking, setAsking] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const canSpeak = useSyncExternalStore(never, () => assist && speech() !== null, () => false);

  const mention = assist ? mentionAt(value, Math.min(cursor, value.length)) : null;
  const query = mention && mention.start !== dismissed ? mention.query.trim() : "";
  const items = query.length >= 2 && found.query === query ? found.items : [];

  useEffect(() => {
    if (query.length < 2) return;
    const control = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/merchant/ask/mentions?q=${encodeURIComponent(query)}`, { signal: control.signal })
        .then((res) => (res.ok ? res.json() : { items: [] }))
        .then((data) => {
          setFound({ query, items: data.items ?? [] });
          setPicked(0);
        })
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(timer);
      control.abort();
    };
  }, [query]);

  useEffect(() => () => recognition.current?.abort(), []);

  function choose(item: Mention) {
    if (!mention) return;
    const next = `${value.slice(0, mention.start)}${item.name} ${value.slice(Math.min(cursor, value.length))}`;
    onChange(next);
    setCursor(mention.start + item.name.length + 1);
    setFound({ query: "", items: [] });
    input.current?.focus();
  }

  function listen() {
    const Speech = speech();
    if (!Speech) return;
    const session = new Speech();
    const start = value.trim() ? `${value.trim()} ` : "";
    session.interimResults = true;
    session.continuous = false;
    session.onresult = (e) => {
      const heard = Array.from(e.results, (r) => r[0].transcript).join("");
      onChange(`${start}${heard}`.slice(0, 2000));
    };
    session.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") setVoiceError("The microphone is blocked. Allow it in your browser, then try again.");
      else if (e.error !== "aborted" && e.error !== "no-speech") setVoiceError("Voice didn't work. You can type instead.");
    };
    session.onend = () => setListening(false);
    recognition.current = session;
    setVoiceError(null);
    setListening(true);
    session.start();
  }

  function pressMic() {
    if (listening) return recognition.current?.stop();
    if (localStorage.getItem(VOICE_OK)) return listen();
    setAsking(true);
  }

  return (
    <div className="relative">
      {items.length > 0 && (
        <ul role="listbox" aria-label="Names" className="absolute bottom-full left-0 right-0 z-10 mb-2 max-h-56 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-lg">
          {items.map((item, i) => (
            <li key={`${item.type}-${item.name}`} role="option" aria-selected={i === picked}>
              <button
                type="button"
                // Keeps the cursor in the box while picking with the mouse.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(item)}
                className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm ${i === picked ? "bg-slate-100" : "hover:bg-slate-50"}`}
              >
                {item.type === "donor" ? <User aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" /> : <Link2 aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />}
                <span className="min-w-0 flex-1 truncate font-medium text-slate-900">{item.name}</span>
                <span className="shrink-0 text-xs text-slate-400">{item.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {asking && (
        <div className="mb-2 rounded-2xl border border-slate-200 bg-white p-3 text-xs text-slate-600 shadow-sm">
          <p>Your browser turns speech into text and may send the audio, including any names you say, to its maker (such as Google or Apple). Nothing is sent to the assistant until you press send.</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => {
                localStorage.setItem(VOICE_OK, "1");
                setAsking(false);
                listen();
              }}
              className="rounded-lg px-3 py-1.5 font-semibold text-white"
              style={{ backgroundColor: BRAND }}
            >
              Use voice
            </button>
            <button type="button" onClick={() => setAsking(false)} className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700">
              Not now
            </button>
          </div>
        </div>
      )}
      {voiceError && (
        <p role="alert" className="mb-2 text-sm text-rose-600">
          {voiceError}
        </p>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          recognition.current?.abort();
          onSend();
        }}
        className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm focus-within:border-[color:var(--brand-primary,#818cf8)]"
      >
        <input
          ref={input}
          data-ask-input
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setCursor(e.target.selectionStart ?? e.target.value.length);
            setDismissed(null);
          }}
          onSelect={(e) => setCursor(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={(e) => {
            if (!items.length) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setPicked((p) => (p + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
            } else if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              choose(items[picked]);
            } else if (e.key === "Escape") {
              // Closes the list only, not the side panel.
              e.stopPropagation();
              setDismissed(mention?.start ?? null);
            }
          }}
          maxLength={2000}
          placeholder={listening ? "Listening…" : placeholder}
          aria-label="Your question"
          className="w-full bg-transparent px-2 py-2 text-sm text-slate-900 outline-none"
        />
        <div className="flex items-center justify-between gap-3">
          <div role="group" aria-label="Answer style" className="flex gap-1 text-xs">
            {(["haiku", "sonnet"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={model === option}
                onClick={() => onModel(option)}
                className={`rounded-lg px-2.5 py-1 font-semibold ${model === option ? "bg-slate-100 text-slate-800" : "text-slate-400 hover:text-slate-600"}`}
              >
                {option === "haiku" ? "Quick" : "Detailed"}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {canSpeak && (
              <button
                type="button"
                onClick={pressMic}
                aria-label={listening ? "Stop listening" : "Speak your question"}
                aria-pressed={listening}
                title={listening ? "Stop listening" : "Speak your question"}
                className={`flex h-9 w-9 items-center justify-center rounded-xl ${listening ? "bg-rose-50 text-rose-600 motion-safe:animate-pulse" : "text-slate-500 hover:bg-slate-100"}`}
              >
                <Mic className="h-4 w-4" />
              </button>
            )}
            {busy ? (
              <button type="button" onClick={onStop} aria-label="Stop" title="Stop" className="flex h-9 w-9 items-center justify-center rounded-xl text-white" style={{ backgroundColor: BRAND }}>
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button type="submit" aria-label="Send" disabled={!value.trim()} className="flex h-9 w-9 items-center justify-center rounded-xl text-white disabled:opacity-40" style={{ backgroundColor: BRAND }}>
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
