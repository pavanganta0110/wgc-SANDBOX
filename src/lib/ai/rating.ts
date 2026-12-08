/**
 * Thumbs up or down on an answer. Only the mark is kept, on the usage row that question already has:
 * no question or answer text. A user can mark their own questions and nobody else's.
 */
import type { Prisma } from "@prisma/client";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { prisma } from "@/lib/prisma";
import { AI_ACTION } from "./usageLimit";

export type Rating = "up" | "down";

export async function rateAnswer(auth: MerchantAuthContext, id: string, rating: Rating): Promise<boolean> {
  const row = await prisma.dashboardAuditLog.findFirst({
    where: { id, churchId: auth.churchId, actorUserId: auth.userId, action: AI_ACTION },
    select: { metadata: true },
  });
  if (!row) return false;
  const metadata = { ...((row.metadata ?? {}) as Record<string, unknown>), rating };
  await prisma.dashboardAuditLog.update({ where: { id }, data: { metadata: metadata as Prisma.InputJsonValue } });
  return true;
}
