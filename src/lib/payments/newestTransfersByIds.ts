import { chunkIds, withCustomPlan, LONG_LIST } from "@/lib/db/inChunks";

/**
 * The newest `take` transfers matching an id filter. `query` must return the
 * Prisma query itself, ordered by createdAtFinix descending with that `take`; a
 * long filter is run in slices and the slices' newest rows are merged.
 */
export async function newestTransfersByIds<T extends { createdAtFinix: Date | null }>(
  ids: string[] | null,
  take: number,
  query: (ids: string[] | null) => PromiseLike<T[]>,
): Promise<T[]> {
  if (ids === null || ids.length <= LONG_LIST) return query(ids);
  let newest: T[] = [];
  // Postgres puts a missing date first in a descending order; so does this.
  const at = (t: T) => t.createdAtFinix?.getTime() ?? Number.MAX_SAFE_INTEGER;
  for (const chunk of chunkIds(ids)) {
    newest = newest.concat(await withCustomPlan(query(chunk))).sort((a, b) => at(b) - at(a)).slice(0, take);
  }
  return newest;
}
