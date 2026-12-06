import { describe, it, expect } from "vitest";
import { sweepBatch } from "../sweepBatch";

const queue = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `a${i}` }));
const finder = (rows: { id: string }[]) => async (order: "asc" | "desc", take: number) =>
  (order === "asc" ? rows : [...rows].reverse()).slice(0, take);

describe("sweepBatch", () => {
  it("reaches the newest stuck row even behind a long queue", async () => {
    const ids = (await sweepBatch(finder(queue(500)), 5)).map((r) => r.id);
    expect(ids).toEqual(["a0", "a1", "a2", "a499", "a498"]);
  });

  it("returns each row once when the queue is short", async () => {
    expect((await sweepBatch(finder(queue(4)), 5)).map((r) => r.id).sort()).toEqual(["a0", "a1", "a2", "a3"]);
    expect(await sweepBatch(finder(queue(2)), 100)).toHaveLength(2);
    expect(await sweepBatch(finder(queue(0)), 5)).toHaveLength(0);
  });

  it("never returns more than the limit", async () => {
    expect(await sweepBatch(finder(queue(500)), 100)).toHaveLength(100);
    expect(await sweepBatch(finder(queue(500)), 1)).toHaveLength(1);
  });
});
