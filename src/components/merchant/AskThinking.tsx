import { Check } from "lucide-react";

const BRAND = "var(--brand-primary, #4f46e5)";

function Dots() {
  return (
    <span aria-hidden="true" className="flex items-center gap-1">
      {[0, 150, 300].map((delay) => (
        <span key={delay} className="h-1.5 w-1.5 rounded-full motion-safe:animate-[ask-dot_1.2s_ease-in-out_infinite]" style={{ backgroundColor: BRAND, animationDelay: `${delay}ms` }} />
      ))}
    </span>
  );
}

/** What the assistant is doing now, with the finished steps ticked off above it. */
export default function AskThinking({ steps }: { steps: string[] }) {
  const current = steps.at(-1) ?? "Reading your question";
  return (
    <div role="status" className="inline-flex flex-col gap-2 self-start rounded-2xl rounded-tl-md border border-slate-200 bg-white px-4 py-3 shadow-sm">
      {steps.slice(0, -1).map((step, i) => (
        <div key={i} className="flex items-center gap-2.5 text-xs text-slate-400">
          <Check aria-hidden="true" className="h-3.5 w-3.5" />
          {step}
        </div>
      ))}
      <div key={current} className="flex items-center gap-2.5 text-sm text-slate-600 motion-safe:animate-[ask-in_0.25s_ease-out]">
        <Dots />
        {current}
      </div>
    </div>
  );
}
