import { describe, it, expect, vi, beforeEach } from "vitest";

const { $transaction, $executeRawUnsafe } = vi.hoisted(() => ({ $transaction: vi.fn(), $executeRawUnsafe: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction, $executeRawUnsafe } }));

import { findManyInChunks, LONG_LIST } from "@/lib/db/inChunks";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `id${i}`);

describe("findManyInChunks", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    $executeRawUnsafe.mockReturnValue(Promise.resolve(0));
    $transaction.mockImplementation((queries: Promise<unknown>[]) => Promise.all(queries));
  });

  it("passes a short list straight through", async () => {
    const list = ids(3);
    const query = vi.fn(async (c: string[]) => c);
    expect(await findManyInChunks(list, query)).toBe(list);
    expect(query).toHaveBeenCalledTimes(1);
    expect($transaction).not.toHaveBeenCalled();
  });

  it("asks for a fresh query plan for a long list", async () => {
    expect(await findManyInChunks(ids(LONG_LIST + 1), async (c) => c)).toHaveLength(LONG_LIST + 1);
    expect($executeRawUnsafe).toHaveBeenCalledWith("SET LOCAL plan_cache_mode = force_custom_plan");
    expect($transaction).toHaveBeenCalledTimes(1);
  });

  it("splits a large list below the database limit and joins every row once", async () => {
    const query = vi.fn(async (c: string[]) => c);
    const rows = await findManyInChunks(ids(100_005), query);
    expect(rows).toHaveLength(100_005);
    expect(new Set(rows).size).toBe(100_005);
    expect(Math.max(...query.mock.calls.map((c) => c[0].length))).toBe(10_000);
  });

  it("does not return a row twice for a repeated id split across slices", async () => {
    expect(await findManyInChunks(["a", "b", "c", "a"], async (c) => c, 2)).toEqual(["a", "b", "c"]);
  });
});
