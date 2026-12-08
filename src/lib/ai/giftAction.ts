/**
 * Prepares the record of a cash or check gift already received. Nothing is charged and nothing is saved here:
 * the card's button posts to the same API as the External Donations screen, which checks permission again.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { hasPermission } from "@/lib/auth/permissions";
import { findPossibleDuplicateExternalDonation } from "@/lib/donations/checkExternalDonationDuplicate";
import { formatCents } from "@/lib/format";
import { allowedFundIdsFor } from "@/lib/giving/fundPermissions";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { prisma } from "@/lib/prisma";
import { queryDonorReport } from "@/lib/reporting/donorReport";
import { DEFAULT_SOURCE_TOGGLES } from "@/lib/reporting/types";
import { safeName } from "./chatTools";
import { ToolInputError } from "./toolError";
import type { ChatAction } from "./actionTools";
import { screensFor } from "./screens";

export const GIFT_TOOL: Anthropic.Beta.BetaTool = {
  name: "prepare_cash_or_check_gift",
  description:
    "Prepare the record of a cash or check gift the organization has already received. It charges nothing. Call it as soon as you know the amount, cash or check, and the donor's name (or that it was anonymous); this tool finds out whether that donor exists. Do not ask first about the fund, date, check number, receipt or whether the donor is new: leave those out unless the user said them, and the date means today. The card lets the user check everything before saving.",
  input_schema: {
    type: "object",
    properties: {
      amount_dollars: { type: "number" },
      method: { type: "string", enum: ["CASH", "CHECK"] },
      donor_name: { type: "string" },
      anonymous: { type: "boolean" },
      new_donor: { type: "boolean", description: "Only after the user says this is a new donor to add." },
      date: { type: "string", description: "YYYY-MM-DD the gift was received." },
      check_number: { type: "string" },
      fund_name: { type: "string" },
      send_receipt: { type: "boolean", description: "Only if the user asks for a receipt to be emailed." },
    },
    required: ["amount_dollars", "method"],
  },
};

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export async function prepareGift(auth: MerchantAuthContext, input: unknown, embeddedMenu: string[] | null): Promise<{ result: unknown; action: ChatAction }> {
  const args = (input ?? {}) as Record<string, unknown>;
  if (!hasPermission(auth, "canCreateExternalDonation") || !screensFor(auth, embeddedMenu).some((s) => s.href === "/merchant/donations/external")) {
    throw new ToolInputError("This user isn't allowed to record cash or check gifts.");
  }
  const cents = Math.round(Number(args.amount_dollars) * 100);
  if (!(cents >= 1 && cents <= 100_000_000)) throw new ToolInputError("Ask for the amount, up to $1,000,000.");
  const method = args.method === "CASH" || args.method === "CHECK" ? args.method : null;
  if (!method) throw new ToolInputError("Ask whether it was cash or a check.");

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: await getOrgTimeZone(auth.churchId) }).format(new Date());
  const date = text(args.date, 10) || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new ToolInputError("Ask for the date the gift was received.");
  }
  if (date > today) throw new ToolInputError("The date can't be in the future. Ask when the gift was received.");

  const anonymous = args.anonymous === true;
  const name = text(args.donor_name, 100);
  if (!anonymous && !name) throw new ToolInputError("Ask who gave it, or whether it was anonymous.");

  let donor: { id: string; name: string } | null = null;
  if (!anonymous) {
    const found = await queryDonorReport(auth, {
      reportType: "DONORS",
      dateRange: { key: "all" },
      sources: DEFAULT_SOURCE_TOGGLES,
      amountCalculation: "NET",
      columns: ["donorName"],
      filters: { search: name },
      sortBy: "DONOR_NAME",
      sortDirection: "asc",
      page: 1,
      pageSize: 5,
    });
    const exact = found.rows.filter((r) => r.donorName?.trim().toLowerCase() === name.toLowerCase());
    const match = exact.length === 1 ? exact[0] : found.totalCount === 1 && args.new_donor !== true ? found.rows[0] : null;
    if (match) donor = { id: match.donorId, name: safeName(match.donorName) };
    else if (found.totalCount > 0 && args.new_donor !== true) {
      throw new ToolInputError(
        `Several donors match: ${found.rows.map((r) => safeName(r.donorName)).join(", ")}. Ask which one by full name. If they have the same name, send them to the External Donations screen to pick.`,
      );
    } else if (args.new_donor !== true) {
      throw new ToolInputError(`No donor matches "${name}". Ask whether to add them as a new donor.`);
    }
  }

  let fund: { id: string; name: string } | null = null;
  const fundName = text(args.fund_name, 120);
  if (fundName) {
    const allowed = await allowedFundIdsFor(auth);
    const funds = (await prisma.fund.findMany({ where: { churchId: auth.churchId, isActive: true }, select: { id: true, name: true } })).filter((f) => !allowed || allowed.has(f.id));
    fund = funds.find((f) => f.name.toLowerCase() === fundName.toLowerCase()) ?? null;
    if (!fund) throw new ToolInputError(`No fund named "${fundName}". Available funds: ${funds.map((f) => f.name).join(", ") || "none"}.`);
  }

  const duplicate = donor
    ? await findPossibleDuplicateExternalDonation({ churchId: auth.churchId, donorId: donor.id, donationAmountCents: cents, donationDate: new Date(date) })
    : null;
  const warning = duplicate
    ? `A ${formatCents(duplicate.donationAmountCents)} gift from this donor dated ${duplicate.donationDate.toISOString().slice(0, 10)} is already recorded. Check it isn't the same one.`
    : null;

  const checkNumber = method === "CHECK" ? text(args.check_number, 40) : "";
  const receipt = args.send_receipt === true && !anonymous;
  const donorLabel = anonymous ? "Anonymous" : (donor?.name ?? `${name} (new donor)`);
  return {
    result: `Prepared. Nothing is saved yet; the user must press the button under your reply.${warning ? ` Tell them: ${warning}` : ""}`,
    action: {
      kind: "create",
      title: method === "CASH" ? "Cash gift" : "Check gift",
      details: [
        ...(warning ? ([["Check first", warning]] as [string, string][]) : []),
        ["Donor", donorLabel],
        ["Amount", formatCents(cents)],
        ["Received", date],
        ...(checkNumber ? ([["Check number", checkNumber]] as [string, string][]) : []),
        ["Fund", fund?.name ?? "None"],
        ["Email a receipt", receipt ? "Yes" : "No"],
        ["Charges anyone", "No, this only records it"],
      ],
      endpoint: "/api/merchant/donations/external",
      body: {
        donationAmountCents: cents,
        donationDate: date,
        paymentMethod: method,
        // The donor id stays between our server and the browser; the model never sees it.
        ...(anonymous ? { donorMode: "anonymous" } : donor ? { donorMode: "existing", donorId: donor.id } : { donorMode: "new", donorName: name }),
        ...(checkNumber ? { checkNumber } : {}),
        ...(fund ? { fundId: fund.id, fundName: fund.name } : {}),
        sendReceipt: receipt,
      },
      button: "Record gift",
      doneHref: "/merchant/donations/external",
    },
  };
}
