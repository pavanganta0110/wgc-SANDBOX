/**
 * Things the assistant can PREPARE. Nothing here writes: each returns a card the
 * user confirms, and the button calls the same API the normal screen uses, so
 * that route's permission and validation checks still decide.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { hasPermission } from "@/lib/auth/permissions";
import { getDonorPermissions } from "@/lib/donors/donorPermissions";
import { formatCents } from "@/lib/format";
import { allowedFundIdsFor, canManageFunds } from "@/lib/giving/fundPermissions";
import { DEFAULT_DONOR_FIELD_SETTINGS, DEFAULT_RECEIPT_SETTINGS, FREQUENCIES, PAYMENT_METHODS } from "@/lib/givingLinks/types";
import { prisma } from "@/lib/prisma";
import { queryDonorReport } from "@/lib/reporting/donorReport";
import { DEFAULT_SOURCE_TOGGLES } from "@/lib/reporting/types";
import { safeName } from "./chatTools";
import { REPORT_TOOL, ReportRequestError, prepareReport, type DownloadFormat } from "./reportAction";
import { screensFor } from "./screens";
import { GIFT_TOOL, prepareGift } from "./giftAction";
import { STATEMENTS_TOOL, checkStatements } from "./statementsAction";
import { ToolInputError } from "./toolError";

export { ToolInputError };

export type ChatAction =
  | { kind: "create"; title: string; details: [string, string][]; endpoint: string; body: Record<string, unknown>; button: string; doneHref: string }
  | { kind: "download"; title: string; details: [string, string][]; endpoint: string; body: Record<string, unknown>; formats?: DownloadFormat[] }
  | { kind: "open"; title: string; details: [string, string][]; href: string; button: string; draft?: { name: string; subject: string; body: string; lapsedDays?: number } };

export const ACTION_TOOLS: Anthropic.Beta.BetaTool[] = [
  REPORT_TOOL,
  GIFT_TOOL,
  STATEMENTS_TOOL,
  {
    name: "open_screen",
    description: "Offer a button that opens a screen, for a task you cannot prepare yourself. For a how-to question, call read_help first and give the steps in your reply; this button does not answer the question.",
    input_schema: { type: "object", properties: { href: { type: "string", description: "One of the screen paths listed in your instructions." } }, required: ["href"] },
  },
  {
    name: "list_funds",
    description: "The names of the organization's active funds.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "prepare_giving_link",
    description:
      "Prepare a new giving link for the user to confirm. Ask for the title and whether the amount is fixed or chosen by the donor before calling. Ask about recurring giving and payment methods if not said.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        amount_type: { type: "string", enum: ["fixed", "donor_chooses"] },
        amount_dollars: { type: "number", description: "Required when amount_type is fixed." },
        recurring: { type: "boolean" },
        frequencies: { type: "array", items: { type: "string", enum: [...FREQUENCIES] } },
        payment_methods: { type: "array", items: { type: "string", enum: [...PAYMENT_METHODS] } },
        fund_name: { type: "string", description: "Only if the user wants the gift designated to a fund." },
      },
      required: ["title", "amount_type", "recurring"],
    },
  },
  {
    name: "prepare_fund",
    description: "Prepare a new fund for the user to confirm.",
    input_schema: { type: "object", properties: { name: { type: "string" }, description: { type: "string" } }, required: ["name"] },
  },
  {
    name: "prepare_donor_note",
    description: "Prepare a note on a donor's record for the user to confirm. Use when they ask you to remember something about a donor.",
    input_schema: { type: "object", properties: { donor_name: { type: "string" }, note: { type: "string" } }, required: ["donor_name", "note"] },
  },
  {
    name: "prepare_email_campaign",
    description:
      "Draft a donor email. The user then picks recipients and the giving link and sends it themselves. If the email is for donors who haven't given lately, set lapsed_days (the same number of days as the list you showed, otherwise 90) so they are already ticked. In the text use {{firstName}}, {{orgName}} and {{link}}, never a real donor's details.",
    input_schema: {
      type: "object",
      properties: { campaign_name: { type: "string" }, subject: { type: "string" }, body: { type: "string" }, lapsed_days: { type: "integer", minimum: 30, maximum: 1095 } },
      required: ["campaign_name", "subject", "body"],
    },
  },
];

const ACTION_NAMES = new Set(ACTION_TOOLS.map((t) => t.name));
export const isActionTool = (name: string) => ACTION_NAMES.has(name);

const WAITING = "Prepared. Nothing is saved yet; the user must press the button under your reply.";

function text(value: unknown, max: number, field: string): string {
  const v = typeof value === "string" ? value.trim().slice(0, max) : "";
  if (!v) throw new ToolInputError(`${field} is required.`);
  return v;
}

const optionalText = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T[]): T[] {
  const chosen = Array.isArray(value) ? allowed.filter((a) => value.includes(a)) : [];
  return chosen.length ? chosen : fallback;
}

const label = (v: string) => v.toLowerCase().replace(/_/g, " ");

export async function runActionTool(
  auth: MerchantAuthContext,
  name: string,
  input: unknown,
  embeddedMenu: string[] | null = null,
): Promise<{ result: unknown; action?: ChatAction }> {
  const args = (input ?? {}) as Record<string, unknown>;
  const screens = screensFor(auth, embeddedMenu);

  if (name === "open_screen") {
    const screen = screens.find((s) => s.href === args.href);
    if (!screen) throw new ToolInputError("That screen isn't available to this user.");
    return { result: "A button to open the screen is shown.", action: { kind: "open", title: screen.name, details: [], href: screen.href, button: `Open ${screen.name}` } };
  }

  if (name === "prepare_report") {
    try {
      return prepareReport(auth, input, embeddedMenu);
    } catch (err) {
      if (err instanceof ReportRequestError) throw new ToolInputError(err.message);
      throw err;
    }
  }

  if (name === GIFT_TOOL.name) return prepareGift(auth, input, embeddedMenu);
  if (name === STATEMENTS_TOOL.name) return checkStatements(auth, input, embeddedMenu);

  if (name === "list_funds") {
    // A fundraiser gets only the funds on their own links or credited to them, like the Funds screen.
    const allowed = await allowedFundIdsFor(auth);
    const funds = await prisma.fund.findMany({
      where: { churchId: auth.churchId, isActive: true, ...(allowed ? { id: { in: [...allowed] } } : {}) },
      select: { name: true },
      orderBy: { displayOrder: "asc" },
      take: 100,
    });
    return { result: { funds: funds.map((f) => f.name) } };
  }

  if (name === "prepare_giving_link") {
    if (!hasPermission(auth, "canCreateGivingLinks")) throw new ToolInputError("This user isn't allowed to create giving links.");
    const title = text(args.title, 120, "A title");
    const description = optionalText(args.description, 1000);
    const fixed = args.amount_type === "fixed";
    if (!fixed && args.amount_type !== "donor_chooses") throw new ToolInputError("Ask whether the amount is fixed or chosen by the donor.");
    const cents = Math.round(Number(args.amount_dollars) * 100);
    if (fixed && !(cents >= 100 && cents <= 100_000_000)) throw new ToolInputError("A fixed amount must be between $1 and $1,000,000.");
    const recurring = args.recurring === true;
    const frequencies = pick(args.frequencies, FREQUENCIES, ["MONTHLY"]);
    const methods = pick(args.payment_methods, PAYMENT_METHODS, [...PAYMENT_METHODS]);

    let fund: { id: string; name: string } | null = null;
    const fundName = optionalText(args.fund_name, 120);
    if (fundName) {
      const allowed = await allowedFundIdsFor(auth);
      const funds = (await prisma.fund.findMany({ where: { churchId: auth.churchId, isActive: true }, select: { id: true, name: true } })).filter(
        (f) => !allowed || allowed.has(f.id),
      );
      fund = funds.find((f) => f.name.toLowerCase() === fundName.toLowerCase()) ?? null;
      if (!fund) throw new ToolInputError(`No fund named "${fundName}". Available funds: ${funds.map((f) => f.name).join(", ") || "none"}.`);
    }

    return {
      result: WAITING,
      action: {
        kind: "create",
        title: "New giving link",
        details: [
          ["Title", title],
          ...(description ? ([["Description", description]] as [string, string][]) : []),
          ["Amount", fixed ? formatCents(cents) : "Donor chooses"],
          ["Recurring", recurring ? frequencies.map(label).join(", ") : "No"],
          ["Payment methods", methods.map(label).join(", ")],
          ["Fund", fund?.name ?? "None"],
          ["Donors can cover fees", "Yes"],
        ],
        endpoint: "/api/merchant/giving-links",
        body: {
          internalName: title,
          publicTitle: title,
          description: description || null,
          amountType: fixed ? "FIXED" : "VARIABLE",
          ...(fixed ? { fixedAmountCents: cents } : {}),
          allowCustomAmount: true,
          linkType: "MULTI_USE",
          recurringEnabled: recurring,
          allowedFrequencies: frequencies,
          defaultDonationType: "ONE_TIME",
          allowedPaymentMethods: methods,
          donorFieldSettings: DEFAULT_DONOR_FIELD_SETTINGS,
          receiptSettings: DEFAULT_RECEIPT_SETTINGS,
          feeCoverEnabled: true,
          feeCoverDefaultOn: true,
          fundSelectionEnabled: Boolean(fund),
          fundAssignments: fund ? [{ fundId: fund.id, isDefault: true, displayOrder: 0 }] : [],
        },
        button: "Create giving link",
        doneHref: "/merchant/giving-links",
      },
    };
  }

  if (name === "prepare_fund") {
    if (!canManageFunds(auth)) throw new ToolInputError("This user isn't allowed to create funds.");
    const fundName = text(args.name, 120, "A fund name");
    const description = optionalText(args.description, 1000);
    return {
      result: WAITING,
      action: {
        kind: "create",
        title: "New fund",
        details: [["Name", fundName], ...(description ? ([["Description", description]] as [string, string][]) : [])],
        endpoint: "/api/merchant/funds",
        body: { name: fundName, description },
        button: "Create fund",
        doneHref: "/merchant/funds",
      },
    };
  }

  if (name === "prepare_donor_note") {
    if (!getDonorPermissions(auth.impersonation ? "owner" : auth.rawRole).canAddNote) {
      throw new ToolInputError("This user isn't allowed to add donor notes.");
    }
    const search = text(args.donor_name, 100, "A donor name");
    const note = text(args.note, 4000, "The note");
    const found = await queryDonorReport(auth, {
      reportType: "DONORS",
      dateRange: { key: "all" },
      sources: DEFAULT_SOURCE_TOGGLES,
      amountCalculation: "NET",
      columns: ["donorName"],
      filters: { search },
      sortBy: "DONOR_NAME",
      sortDirection: "asc",
      page: 1,
      pageSize: 5,
    });
    if (found.totalCount === 0) throw new ToolInputError(`No donor matches "${search}".`);
    if (found.totalCount > 1) {
      throw new ToolInputError(`Several donors match: ${found.rows.map((r) => safeName(r.donorName)).join(", ")}. Ask for the full name, or send them to the Donors screen.`);
    }
    const donor = found.rows[0];
    return {
      result: WAITING,
      action: {
        kind: "create",
        title: "New donor note",
        details: [["Donor", safeName(donor.donorName)], ["Note", note]],
        // The donor id stays between our server and the browser; the model never sees it.
        endpoint: `/api/merchant/donors/${encodeURIComponent(donor.donorId)}/notes`,
        body: { body: note },
        button: "Save note",
        doneHref: "/merchant/donors",
      },
    };
  }

  if (name === "prepare_email_campaign") {
    if (!screens.some((s) => s.href === "/merchant/giving-campaigns")) throw new ToolInputError("This user isn't allowed to send campaigns.");
    const lapsedDays = Number.isInteger(args.lapsed_days) ? Math.min(1095, Math.max(30, args.lapsed_days as number)) : undefined;
    const draft = { name: text(args.campaign_name, 120, "A campaign name"), subject: text(args.subject, 200, "A subject"), body: text(args.body, 5000, "The message"), ...(lapsedDays ? { lapsedDays } : {}) };
    const to: [string, string][] = lapsedDays ? [["To", `Donors with no gift in ${lapsedDays} days (ticked on the next screen)`]] : [];
    return {
      result: `Draft prepared. ${lapsedDays ? "The next screen opens with those donors already ticked; the user checks the list, picks" : "On the next screen the user picks the recipients and"} the giving link and sends it themselves. To send it they press "Review and send" under this reply.`,
      action: {
        kind: "open",
        title: "Email draft",
        details: [...to, ["Subject", draft.subject], ["Message", draft.body]],
        href: "/merchant/giving-campaigns/create",
        button: "Review and send",
        draft,
      },
    };
  }

  throw new ToolInputError(`Unknown tool ${name}`);
}
