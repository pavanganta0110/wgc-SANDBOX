import { describe, expect, it, vi } from "vitest";

const writes = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { givingCampaign: { create: writes } } }));
const donorReport = vi.fn();
vi.mock("@/lib/reporting/donorReport", () => ({ queryDonorReport: (...a: unknown[]) => donorReport(...a) }));
const session = vi.fn();
vi.mock("@/lib/auth/requireMerchantSession", () => ({ requireMerchantSession: () => session() }));

import { runActionTool } from "../actionTools";
import { GET } from "@/app/api/merchant/giving-campaigns/lapsed/route";

const owner = { userId: "u1", churchId: "church-A", role: "owner", rawRole: "owner", permissionsJson: null } as never;
const get = (days: string) => GET(new Request(`http://localhost/api/merchant/giving-campaigns/lapsed?days=${days}`));

describe("emailing lapsed donors", () => {
  it("puts the number of days on the draft, and nothing is sent", async () => {
    const { action } = await runActionTool(owner, "prepare_email_campaign", { campaign_name: "We miss you", subject: "Hi", body: "Come back", lapsed_days: 90 });
    expect(action).toMatchObject({ kind: "open", draft: { lapsedDays: 90 }, details: [["To", expect.stringContaining("90 days")], ["Subject", "Hi"], ["Message", "Come back"]] });
    expect(writes).not.toHaveBeenCalled();
  });

  it("lists the lapsed donors who have an email and counts the rest", async () => {
    session.mockResolvedValue(owner);
    donorReport.mockResolvedValue({ truncated: false, rows: [{ donorId: "d1", donorName: "A", email: "a@example.com", phone: null }, { donorId: "d2", donorName: "B", email: null, phone: null }] });
    expect(await (await get("90")).json()).toEqual({ donors: [{ id: "d1", name: "A", email: "a@example.com", phone: null }], withoutEmail: 1, partial: false });
    expect(donorReport.mock.calls[0][1].filters).toEqual({ segment: "LAPSED", segmentParams: { lapsedDays: 90 } });
    expect((await get("1")).status).toBe(400);
  });
});
