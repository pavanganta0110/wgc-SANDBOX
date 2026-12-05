import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Queries filtered by a long id list (`{ in: ids }`).
 *
 * Two limits apply. Postgres accepts at most 32,767 bound values in one query,
 * so a large organization's ids fail outright: the list is sliced. And from the
 * sixth run of the same query shape on a connection, Postgres may reuse a plan
 * that compares every row with every id (seen going from 0.05s to 32s with
 * 10,000 ids): long lists ask for a plan made for their own values.
 *
 * Only for queries whose result does not depend on seeing every id at once: no
 * `take`, `skip` or `distinct`, and an `orderBy` only when the caller sorts the
 * joined rows again (or only cares about order among rows sharing an id).
 */
export const IN_CHUNK_SIZE = 10_000;
export const LONG_LIST = 1_000;

/** Runs one Prisma query with a plan built for its actual values. */
export async function withCustomPlan<R>(query: PromiseLike<R>): Promise<R> {
  const [, result] = await prisma.$transaction([
    prisma.$executeRawUnsafe("SET LOCAL plan_cache_mode = force_custom_plan"),
    query as Prisma.PrismaPromise<R>,
  ]);
  return result as R;
}

export function chunkIds<T>(ids: readonly T[], size: number = IN_CHUNK_SIZE): T[][] {
  const unique = [...new Set(ids)];
  const chunks: T[][] = [];
  for (let i = 0; i < unique.length; i += size) chunks.push(unique.slice(i, i + size));
  return chunks;
}

/** Runs `query` once for a short list, or once per slice of a long one. `query` must return the Prisma query itself. */
export async function queryInChunks<R>(ids: string[], query: (chunk: string[]) => PromiseLike<R>, size: number = IN_CHUNK_SIZE): Promise<R[]> {
  // A short list is passed through exactly as given.
  if (ids.length <= Math.min(LONG_LIST, size)) return [await query(ids)];
  const results: R[] = [];
  // One slice at a time: the database connection pool is small.
  for (const chunk of chunkIds(ids, size)) results.push(await withCustomPlan(query(chunk)));
  return results;
}

export async function findManyInChunks<R>(ids: string[], query: (chunk: string[]) => PromiseLike<R[]>, size: number = IN_CHUNK_SIZE): Promise<R[]> {
  const slices = await queryInChunks(ids, query, size);
  return slices.length === 1 ? slices[0] : slices.flat();
}
