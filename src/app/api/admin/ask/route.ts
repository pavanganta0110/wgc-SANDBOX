import { NextResponse } from "next/server";
import { checkChatRateLimit, containsSensitiveNumber, isAiChatEnabled, parseTurns } from "@/lib/ai/chat";
import { answerPlatformQuestion } from "@/lib/ai/platformChat";
import { isAuthError } from "@/lib/auth/errors";
import { requireMfaVerifiedAdminSession } from "@/lib/auth/requireAdminSession";

export const maxDuration = 60;

export async function POST(req: Request) {
  if (!isAiChatEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });

  let session;
  try {
    session = await requireMfaVerifiedAdminSession();
  } catch (err) {
    if (isAuthError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }

  const body = (await req.json().catch(() => null)) as { messages?: unknown; model?: unknown } | null;
  const turns = parseTurns(body?.messages);
  if (!turns) return NextResponse.json({ error: "Type a question." }, { status: 400 });
  if (turns.some((t) => t.role === "user" && containsSensitiveNumber(t.text))) {
    return NextResponse.json({ error: "Please don't type card, bank or Social Security numbers." }, { status: 400 });
  }
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "The assistant isn't set up yet." }, { status: 503 });
  if (!checkChatRateLimit(session.userId)) return NextResponse.json({ error: "Too many questions this hour. Try again later." }, { status: 429 });

  try {
    const { answer } = await answerPlatformQuestion(turns, body?.model === "sonnet" ? "sonnet" : "haiku");
    return NextResponse.json({ answer });
  } catch (err) {
    console.error("admin ai chat failed:", err);
    return NextResponse.json({ error: "The assistant couldn't answer. Try again." }, { status: 502 });
  }
}
