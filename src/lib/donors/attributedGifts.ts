import { findManyInChunks } from "@/lib/db/inChunks";
import { prisma } from "@/lib/prisma";

/**
 * A team member's donor screens count only the gifts credited to them, not everything their donors ever gave.
 * No user id = the whole organization, and the rows come back unchanged.
 */
export async function onlyAttributed<T extends { finixTransferId: string }>(churchId: string, rows: T[], attributedUserId?: string): Promise<T[]> {
  if (!attributedUserId || rows.length === 0) return rows;
  const own = await findManyInChunks(rows.map((r) => r.finixTransferId), (chunk) =>
    prisma.payment.findMany({ where: { churchId, attributedUserId, finixTransferId: { in: chunk } }, select: { finixTransferId: true } }),
  );
  const ids = new Set(own.map((p) => p.finixTransferId));
  return rows.filter((r) => ids.has(r.finixTransferId));
}
