/**
 * The AI spending cap, counted in the database so every server sees the same figure.
 * Each question is one AI_CHAT_ASKED audit row, written BEFORE the AI is called: a lock per organization
 * makes checking and writing one step, so many questions sent at once cannot all slip under the limit.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";

export const AI_ACTION = "AI_CHAT_ASKED";

/** List prices in dollars per million tokens (prompts under 100K). The Anthropic Console has the actual bill. */
export const PRICES = { haiku: { name: "Quick (Haiku)", input: 0.1, output: 0.5 }, sonnet: { name: "Detailed (Sonnet)", input: 2, output: 10 } };

/** What a question is assumed to cost while it is being answered, or if it failed part way. */
const ASSUMED_DOLLARS = { haiku: 0.002, sonnet: 0.04 };

export const QUESTIONS_PER_USER_PER_HOUR = 60;
const DEFAULT_MONTHLY_DOLLARS = 5;
const WARN_AT = 0.8;

export function monthlyLimitDollars(env: Record<string, string | undefined> = process.env): number {
  const set = Number(env.AI_CHAT_MONTHLY_ORG_LIMIT_USD);
  return Number.isFinite(set) && set > 0 ? set : DEFAULT_MONTHLY_DOLLARS;
}

export function costOf(metadata: unknown): number {
  const m = (metadata ?? {}) as Record<string, unknown>;
  const model = m.model === "sonnet" ? "sonnet" : "haiku";
  if (typeof m.inputTokens !== "number" || typeof m.outputTokens !== "number") return ASSUMED_DOLLARS[model];
  return (m.inputTokens * PRICES[model].input + m.outputTokens * PRICES[model].output) / 1_000_000;
}

/** Calendar months in UTC. */
export const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

const resetDay = (now: Date) =>
  new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));

export type Reservation = { ok: true; id: string; notice?: string } | { ok: false; error: string };

export async function reserveQuestion(auth: MerchantAuthContext, model: "haiku" | "sonnet", req: Request, now = new Date()): Promise<Reservation> {
  const { churchId, userId } = auth;
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-chat:${churchId}`}))`;

    const lastHour = await tx.dashboardAuditLog.count({
      where: { churchId, actorUserId: userId, action: AI_ACTION, createdAt: { gte: new Date(now.getTime() - 3_600_000) } },
    });
    if (lastHour >= QUESTIONS_PER_USER_PER_HOUR) return { ok: false as const, error: "Too many questions this hour. Try again later." };

    const month = await tx.dashboardAuditLog.findMany({ where: { churchId, action: AI_ACTION, createdAt: { gte: monthStart(now) } }, select: { metadata: true } });
    const spent = month.reduce((sum, row) => sum + costOf(row.metadata), 0);
    const limit = monthlyLimitDollars();
    if (spent >= limit) {
      return { ok: false as const, error: `Your organization has used this month's AI allowance. It starts again on ${resetDay(now)}. The rest of your dashboard works as usual.` };
    }

    const row = await tx.dashboardAuditLog.create({
      data: {
        churchId,
        actorUserId: userId,
        actorEmail: auth.email ?? null,
        actorRole: auth.rawRole ?? null,
        action: AI_ACTION,
        entityType: "AiChat",
        metadata: { model, pending: true },
        ipAddress: req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || null,
        userAgent: req.headers.get("user-agent") || null,
      },
      select: { id: true },
    });
    const notice = spent >= limit * WARN_AT ? `Your organization has used ${Math.floor((spent / limit) * 100)}% of this month's AI allowance. It starts again on ${resetDay(now)}.` : undefined;
    return { ok: true as const, id: row.id, notice };
  });
}

/** Replaces the assumed cost with what was really used. */
export async function finishQuestion(id: string, metadata: Record<string, unknown>) {
  await prisma.dashboardAuditLog.update({ where: { id }, data: { metadata: metadata as Prisma.InputJsonValue } });
}
