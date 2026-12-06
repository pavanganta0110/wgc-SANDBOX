import { describe, it, expect, vi, beforeEach } from "vitest";

const { findMany, findFirst, updateMany, notify } = vi.hoisted(() => ({ findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), notify: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { orgEmailLog: { findMany, findFirst, updateMany } } }));
vi.mock("@/lib/giving/generateReceipt", () => ({ notifyMerchantOfNewDonation: notify }));

import { retryFailedDonationNotices } from "@/lib/giving/retryFailedNotices";

const run = () => retryFailedDonationNotices(new Date("2026-12-05T12:00:00Z"), 2_000, 0);
const refused = [{ relatedEntityId: "p1", churchId: "c1" }];

describe("retryFailedDonationNotices", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    findMany.mockResolvedValue([]);
    findFirst.mockResolvedValue({ id: "log" });
    updateMany.mockResolvedValue({ count: 1 });
  });

  it("resends a refused notice once", async () => {
    findMany.mockResolvedValueOnce(refused).mockResolvedValueOnce([{ relatedEntityId: "p1", status: "FAILED" }]);
    expect(await run()).toEqual({ checked: 1, sent: 1, failed: 0 });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("p1", "c1");
    expect(findMany.mock.calls[2][0].where.relatedEntityId.notIn).toEqual(["p1"]);
  });

  it("sends nothing for a notice another run has taken", async () => {
    findMany.mockResolvedValueOnce(refused).mockResolvedValueOnce([{ relatedEntityId: "p1", status: "FAILED" }]);
    updateMany.mockResolvedValue({ count: 0 });
    expect(await run()).toEqual({ checked: 0, sent: 0, failed: 0 });
    expect(notify).not.toHaveBeenCalled();
  });

  it("leaves a notice that has since gone out", async () => {
    findMany.mockResolvedValueOnce(refused).mockResolvedValueOnce([{ relatedEntityId: "p1", status: "FAILED" }, { relatedEntityId: "p1", status: "SENT" }]);
    await run();
    expect(notify).not.toHaveBeenCalled();
  });

  it("gives up after four attempts", async () => {
    findMany.mockResolvedValueOnce(refused).mockResolvedValueOnce(Array.from({ length: 4 }, () => ({ relatedEntityId: "p1", status: "FAILED" })));
    await run();
    expect(notify).not.toHaveBeenCalled();
  });
});
