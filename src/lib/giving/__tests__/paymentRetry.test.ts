import { describe, it, expect, vi, beforeEach } from "vitest";

const { db } = vi.hoisted(() => ({
  db: { payment: { findFirst: vi.fn() }, finixTransfer: { findFirst: vi.fn(), findMany: vi.fn() } },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { resolveRetryOf, loadRetryHistory, RETRY_TAG } from "@/lib/giving/paymentRetry";

const scope = { churchId: "c1", givingLinkId: "g1", donorId: "d1" };
const row = { finixTransferId: "TR1", amountCents: 15450, state: "FAILED", createdAtFinix: new Date("2026-12-06T21:23:00Z") };

beforeEach(() => vi.clearAllMocks());

describe("resolveRetryOf", () => {
  it("accepts only this donor's failed payment on the same giving page", async () => {
    db.payment.findFirst.mockResolvedValue({ id: "p1" });
    expect(await resolveRetryOf("p1", scope)).toBe("p1");
    expect(db.payment.findFirst.mock.calls[0][0].where).toEqual({ id: "p1", ...scope, status: "FAILED" });
  });

  it("ignores a missing, unknown or unreadable id", async () => {
    expect(await resolveRetryOf(undefined, scope)).toBeNull();
    expect(db.payment.findFirst).not.toHaveBeenCalled();
    db.payment.findFirst.mockResolvedValue(null);
    expect(await resolveRetryOf("someone-elses", scope)).toBeNull();
    db.payment.findFirst.mockRejectedValue(new Error("db down"));
    expect(await resolveRetryOf("p1", scope)).toBeNull();
  });
});

describe("loadRetryHistory", () => {
  it("lists the retries of a failed payment, within the organization", async () => {
    db.finixTransfer.findMany.mockResolvedValue([{ ...row, finixTransferId: "TR2", state: "SUCCEEDED" }]);
    const { retries, retryOf } = await loadRetryHistory("c1", { id: "p1", status: "FAILED" }, null);
    expect(retryOf).toBeNull();
    expect(retries).toMatchObject([{ transferId: "TR2", state: "SUCCEEDED" }]);
    expect(db.finixTransfer.findMany.mock.calls[0][0].where).toEqual({ churchId: "c1", tagsJson: { path: [RETRY_TAG], equals: "p1" } });
  });

  it("points a retry back to the failed payment", async () => {
    db.payment.findFirst.mockResolvedValue({ finixTransferId: "TR1" });
    db.finixTransfer.findFirst.mockResolvedValue(row);
    const { retryOf } = await loadRetryHistory("c1", { id: "p2", status: "SUCCEEDED" }, { [RETRY_TAG]: "p1" });
    expect(retryOf).toMatchObject({ transferId: "TR1", state: "FAILED" });
    expect(db.finixTransfer.findMany).not.toHaveBeenCalled();
  });
});
