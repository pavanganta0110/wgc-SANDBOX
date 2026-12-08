import { NextResponse } from "next/server";
import { requireMerchantSession, type MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { requirePermission } from "@/lib/auth/permissions";
import { isAuthError } from "@/lib/auth/errors";
import { logDashboardAction } from "@/lib/dashboardAudit";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { allowedEmbeddedHrefs, limitEmbeddedMenuForRole } from "@/lib/partners/embeddedMenu";
import { prisma } from "@/lib/prisma";
import { answerQuestion, checkChatRateLimit, containsSensitiveNumber, isAiChatEnabled, parseTurns } from "@/lib/ai/chat";

export const maxDuration = 60;

/** Inside a partner's frame only the screens that partner shows can be offered. */
async function loadEmbeddedMenu(auth: MerchantAuthContext): Promise<string[] | null> {
  if (!auth.embedded) return null;
  const church = await prisma.church.findUnique({ where: { id: auth.churchId }, select: { partnerId: true } });
  if (!church?.partnerId) return null;
  const partner = await prisma.partner.findUnique({ where: { id: church.partnerId }, select: { embeddedMenuJson: true } });
  return limitEmbeddedMenuForRole(allowedEmbeddedHrefs(partner?.embeddedMenuJson), auth.role);
}

/**
 * POST {messages, model}. Asked with "Accept: application/x-ndjson", the reply is one JSON object per line:
 * {step} while it works, then {answer, actions, suggestions} or {error}. Refusals before any work are plain JSON.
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

  const body = (await req.json().catch(() => null)) as { messages?: unknown; model?: unknown } | null;
  const turns = parseTurns(body?.messages);
  if (!turns) return NextResponse.json({ error: "Type a question." }, { status: 400 });
  if (turns.some((t) => t.role === "user" && containsSensitiveNumber(t.text))) {
    return NextResponse.json({ error: "Please don't type card, bank or Social Security numbers." }, { status: 400 });
  }
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "The assistant isn't set up yet." }, { status: 503 });
  if (!checkChatRateLimit(auth.userId)) return NextResponse.json({ error: "Too many questions this hour. Try again later." }, { status: 429 });

  const model = body?.model === "sonnet" ? "sonnet" : "haiku";
  const answer = async (onStep?: (label: string) => void) => {
    const timeZone = await getOrgTimeZone(auth.churchId);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
    const { answer, toolsUsed, usage, actions, helpTopics, unanswered, suggestions } = await answerQuestion(auth, turns, model, today, await loadEmbeddedMenu(auth), onStep);
    // The question and answer are deliberately not stored; only what kind of help was needed (see questionLog.ts).
    await logDashboardAction({
      churchId: auth.churchId,
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.rawRole,
      action: "AI_CHAT_ASKED",
      entityType: "AiChat",
      metadata: { model, toolsUsed, helpTopics, unanswered, ...usage },
      req,
    }).catch((err) => console.error("ai chat audit log failed:", err));
    return { answer, actions, suggestions };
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
