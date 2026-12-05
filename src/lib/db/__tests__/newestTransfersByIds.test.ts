import { describe, it, expect, vi } from "vitest";
vi.mock("@/lib/prisma", () => ({ prisma: { $executeRawUnsafe: () => Promise.resolve(0), $transaction: (queries: Promise<unknown>[]) => Promise.all(queries) } }));

import { newestTransfersByIds } from "@/lib/payments/newestTransfersByIds";

const row = (n: number) => ({ id: `id${n}`, createdAtFinix: new Date(n * 1000) });

describe("newestTransfersByIds", () => {
  it("runs one query when there is no id filter", async () => {
    const query = vi.fn(async () => [row(1)]);
    await newestTransfersByIds(null, 100, query);
    expect(query).toHaveBeenCalledWith(null);
  });

  it("returns the newest rows across slices of a large filter", async () => {
    const ids = Array.from({ length: 25_000 }, (_, i) => `id${i}`);
    const query = async (chunk: string[] | null) => chunk!.map((id) => row(Number(id.slice(2)))).sort((a, b) => b.createdAtFinix.getTime() - a.createdAtFinix.getTime()).slice(0, 3);
    expect((await newestTransfersByIds(ids, 3, query)).map((r) => r.id)).toEqual(["id24999", "id24998", "id24997"]);
  });
});
