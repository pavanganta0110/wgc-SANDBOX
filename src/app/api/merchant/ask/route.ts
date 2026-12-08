import { NextResponse } from "next/server";
import { requireMerchantSession, type MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { requirePermission } from "@/lib/auth/permissions";
import { isAuthError } from "@/lib/auth/errors";
import { logDashboardAction } from "@/lib/dashboardAudit";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { allowedEmbeddedHrefs, limitEmbeddedMenuForRole } from "@/lib/partners/embeddedMenu";
import { prisma } from "@/lib/prisma";
import { answerQuestion, checkChatRateLimit, containsSensitiveNumber, isAiChatEnabled, type ChatTurn } from "@/lib/ai/chat";

export const maxDuration = 60;

const MAX_HISTORY = 10;
const MAX_TEXT = 2000;

function parseTurns(value: unknown): ChatTurn[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const turns: ChatTurn[] = [];
  for (const item of value.slice(-MAX_HISTORY)) {
    const { role, text } = (item ?? {}) as Record<string, unknown>;
    if ((role !== "user" && role !== "assistant") || typeof text !== "string" || !text.trim()) return null;
    turns.push({ role, text: text.slice(0, MAX_TEXT) });
  }
  while (turns[0]?.role === "assistant") turns.shift();
  return turns.at(-1)?.role === "user" ? turns : null;
}

/** Inside a partner's frame only the screens that partner shows can be offered. */
async function loadEmbeddedMenu(auth: MerchantAuthContext): Promise<string[] | null> {
  if (!auth.embedded) return null;
  const church = await prisma.church.findUnique({ where: { id: auth.churchId }, select: { partnerId: true } });
  if (!church?.partnerId) return null;
  const partner = await prisma.partner.findUnique({ where: { id: church.partnerId }, select: { embeddedMenuJson: true } });
  return limitEmbeddedMenuForRole(allowedEmbeddedHrefs(partner?.embeddedMenuJson), auth.role);
}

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

  try {
    const timeZone = await getOrgTimeZone(auth.churchId);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
    const model = body?.model === "sonnet" ? "sonnet" : "haiku";
    const { answer, toolsUsed, actions } = await answerQuestion(auth, turns, model, today, await loadEmbeddedMenu(auth));
    // The question and answer are deliberately not stored; only that the assistant was used.
    await logDashboardAction({
      churchId: auth.churchId,
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.rawRole,
      action: "AI_CHAT_ASKED",
      entityType: "AiChat",
      metadata: { model, toolsUsed },
      req,
    }).catch((err) => console.error("ai chat audit log failed:", err));
    return NextResponse.json({ answer, actions });
  } catch (err) {
    console.error("ai chat failed:", err);
    return NextResponse.json({ error: "The assistant couldn't answer. Try again." }, { status: 502 });
  }
}
