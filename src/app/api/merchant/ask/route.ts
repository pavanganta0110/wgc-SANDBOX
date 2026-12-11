import { NextResponse } from "next/server";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { requirePermission } from "@/lib/auth/permissions";
import { isAuthError } from "@/lib/auth/errors";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { loadEmbeddedMenu } from "@/lib/ai/embeddedMenuForChat";
import { describePage } from "@/lib/ai/pageContext";
import { answerQuestion, containsSensitiveNumber, isAiChatEnabled, parseTurns } from "@/lib/ai/chat";
import { finishQuestion, reserveQuestion } from "@/lib/ai/usageLimit";
import { hasAskAddon } from "@/lib/billing/aiAddon";

export const maxDuration = 60;

/**
 * POST {messages, model, page?}. Asked with "Accept: application/x-ndjson", the reply is one JSON object per line:
 * {step} while it works, then {id, answer, actions, suggestions, links, notice?} or {error}. Refusals before any work are plain JSON.
 */
export async function POST(req: Request) {
  if (!isAiChatEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });

  let auth;
  try {
    auth = await requireMerchantSession();
    requirePermission(auth, "canViewDonors");
  } catch (err) {
    if (isAuthError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }

  if (!(await hasAskAddon(auth.churchId))) {
    return NextResponse.json({ error: "Add Ask WGC in Billing to use the assistant." }, { status: 402 });
  }

  const body = (await req.json().catch(() => null)) as { messages?: unknown; model?: unknown; page?: unknown } | null;
  const turns = parseTurns(body?.messages);
  if (!turns) return NextResponse.json({ error: "Type a question." }, { status: 400 });
  if (turns.some((t) => t.role === "user" && containsSensitiveNumber(t.text))) {
    return NextResponse.json({ error: "Please don't type card, bank or Social Security numbers." }, { status: 400 });
  }
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "The assistant isn't set up yet." }, { status: 503 });

  const model = body?.model === "sonnet" ? "sonnet" : "haiku";
  const reservation = await reserveQuestion(auth, model, req);
  if (!reservation.ok) return NextResponse.json({ error: reservation.error }, { status: 429 });
  const answer = async (onStep?: (label: string) => void) => {
    const timeZone = await getOrgTimeZone(auth.churchId);
    const embeddedMenu = await loadEmbeddedMenu(auth);
    // A page that can't be described is not a reason to refuse the question.
    const pageNote = await describePage(auth, body?.page, embeddedMenu).catch((err) => {
      console.error("ai chat page context failed:", err);
      return null;
    });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
    const { answer, toolsUsed, usage, actions, helpTopics, unanswered, suggestions, links } = await answerQuestion(auth, turns, model, today, embeddedMenu, onStep, pageNote);
    // The question and answer are deliberately not stored; only what kind of help was needed (see questionLog.ts).
    await finishQuestion(reservation.id, { model, toolsUsed, helpTopics, unanswered, ...usage }).catch((err) => console.error("ai chat usage log failed:", err));
    return { id: reservation.id, answer, actions, suggestions, links, notice: reservation.notice };
  };
  const failed = (err: unknown) => {
    console.error("ai chat failed:", err);
    return { error: "The assistant couldn't answer. Try again." };
  };

  if (!req.headers.get("accept")?.includes("application/x-ndjson")) {
    try {
      return NextResponse.json(await answer());
    } catch (err) {
      return NextResponse.json(failed(err), { status: 502 });
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (line: unknown) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        } catch {
          // The browser went away; the work still finishes and is logged.
        }
      };
      try {
        send(await answer((step) => send({ step })));
      } catch (err) {
        send(failed(err));
      }
      try {
        controller.close();
      } catch {}
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
