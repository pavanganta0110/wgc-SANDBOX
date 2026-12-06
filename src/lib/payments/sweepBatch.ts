/**
 * Which stuck rows a recovery sweep looks at: half the oldest and half the newest. Rows with nothing at the processor
 * yet stay in the queue until they are old enough to close, so oldest-first alone would keep re-reading those and make
 * a charge lost a few minutes ago wait behind them.
 */
export async function sweepBatch<T extends { id: string }>(find: (order: "asc" | "desc", take: number) => Promise<T[]>, limit: number): Promise<T[]> {
  const oldestShare = Math.ceil(limit / 2);
  const oldest = await find("asc", oldestShare);
  if (oldest.length < oldestShare || limit === oldestShare) return oldest;
  const seen = new Set(oldest.map((row) => row.id));
  const newest = await find("desc", limit - oldestShare);
  return [...oldest, ...newest.filter((row) => !seen.has(row.id))];
}
