/**
 * How ready the year-end giving statements are, with a button to the screen that makes and sends them.
 * Counts follow the Annual Statements screen. Nothing is generated or sent here.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { resolveScopedDonorIds } from "@/lib/auth/scopes";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { findManyInChunks } from "@/lib/db/inChunks";
import { computeAddressStatus } from "@/lib/donors/donorAddress";
import { isValidEmail } from "@/lib/donors/donorContact";
import { getDonorPermissions } from "@/lib/donors/donorPermissions";
import { findEligibleDonorsForYear } from "@/lib/donors/yearEndStatements";
import { getOrgTimeZone } from "@/lib/orgTimeZone";
import { prisma } from "@/lib/prisma";
import { safeName } from "./chatTools";
import { ToolInputError } from "./toolError";
import type { ChatAction } from "./actionTools";
import { screensFor } from "./screens";

export const STATEMENTS_TOOL: Anthropic.Beta.BetaTool = {
  name: "check_year_end_statements",
  description:
    "For year-end giving statements: how many donors get one for a year, who is missing an email or mailing address, how many are made and sent, with a button to the screen that makes and sends them. Leave year out for the usual one.",
  input_schema: { type: "object", properties: { year: { type: "integer" } } },
};

export async function checkStatements(auth: MerchantAuthContext, input: unknown, embeddedMenu: string[] | null): Promise<{ result: unknown; action: ChatAction }> {
  if (!getDonorPermissions(auth.impersonation ? "owner" : auth.rawRole).canView || !screensFor(auth, embeddedMenu).some((s) => s.href === "/merchant/donors")) {
    throw new ToolInputError("This user isn't allowed to see donor statements.");
  }
  // Statements cover the whole organization, so someone limited to their own donors doesn't get the figures.
  if ((await resolveScopedDonorIds(auth, await resolveViewScope(auth))) !== null) {
    throw new ToolInputError("Year-end statements are for the whole organization; this user only sees their own donors.");
  }

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: await getOrgTimeZone(auth.churchId) }).format(new Date());
  const thisYear = Number(today.slice(0, 4));
  const asked = Number((input as { year?: unknown } | null)?.year);
  // In December people are getting this year's ready; the rest of the year, last year's.
  const year = Number.isInteger(asked) && asked >= thisYear - 5 && asked <= thisYear ? asked : today.slice(5, 7) === "12" ? thisYear : thisYear - 1;

  const ids = (await findEligibleDonorsForYear(auth.churchId, year)).map((e) => e.donorId);
  const [donors, statements] = ids.length
    ? await Promise.all([
        findManyInChunks(ids, (chunk) => prisma.donor.findMany({ where: { id: { in: chunk }, churchId: auth.churchId } })),
        findManyInChunks(ids, (chunk) => prisma.annualDonationStatement.findMany({ where: { donorId: { in: chunk }, churchId: auth.churchId, taxYear: year, supersededAt: null } })),
      ])
    : [[], []];

  const noEmail = donors.filter((d) => !d.email || !isValidEmail(d.email));
  const noAddress = donors.filter((d) => computeAddressStatus(d) === "MISSING").length;
  const sent = statements.filter((s) => s.sentAt).length;
  const unfinished = year === thisYear ? `${year} isn't over, so wait until January to send, or later gifts will be left out.` : null;

  return {
    result: {
      howToReply: "In your reply give the number of donors with gifts, how many are missing an email and a mailing address, and the note if there is one. A button to the statements screen is already shown, so do not call open_screen or read_help.",
      year,
      donorsWithGifts: donors.length,
      haveEmail: donors.length - noEmail.length,
      missingEmail: noEmail.length,
      firstMissingEmailNames: noEmail.slice(0, 10).map((d) => safeName(d.name)),
      missingMailingAddress: noAddress,
      statementsMade: statements.length,
      statementsSent: sent,
      note: unfinished,
    },
    action: {
      kind: "open",
      title: `${year} giving statements`,
      details: [
        ...(unfinished ? ([["Note", unfinished]] as [string, string][]) : []),
        ["Donors with gifts", String(donors.length)],
        ["Missing email", String(noEmail.length)],
        ["Missing mailing address", String(noAddress)],
        ["Made / sent", `${statements.length} / ${sent}`],
      ],
      href: `/merchant/donors/annual-statements?year=${year}`,
      button: "Open statements",
    },
  };
}
