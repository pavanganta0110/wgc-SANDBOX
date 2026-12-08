/**
 * Tells the model which record the user is looking at. The browser only sends an address; the record is read here
 * with the signed-in user's own organization and view scope, so another organization's address yields nothing.
 */
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { buildGivingLinkListScope, resolveScopedDonorIds } from "@/lib/auth/scopes";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { formatCents } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { queryDonorReport } from "@/lib/reporting/donorReport";
import { DEFAULT_SOURCE_TOGGLES, MAX_AGGREGATED_DONORS } from "@/lib/reporting/types";
import { safeName } from "./chatTools";
import { pageRecord } from "./pageRecord";
import { screensFor } from "./screens";

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "never");

export async function describePage(auth: MerchantAuthContext, path: unknown, embeddedMenu: string[] | null): Promise<string | null> {
  const record = pageRecord(path);
  if (!record) return null;
  const screen = record.kind === "donor" ? "/merchant/donors" : "/merchant/giving-links";
  if (!screensFor(auth, embeddedMenu).some((s) => s.href === screen)) return null;
  const viewScope = await resolveViewScope(auth);

  if (record.kind === "giving_link") {
    const link = await prisma.givingLink.findFirst({
      where: { AND: [buildGivingLinkListScope(auth, viewScope), { id: record.id }] },
      select: { internalName: true, successfulDonations: true, totalCollectedCents: true, refundedCents: true, returnedCents: true },
    });
    if (!link) return null;
    const net = link.totalCollectedCents - link.refundedCents - link.returnedCents;
    return `Giving link ${JSON.stringify(link.internalName)}: ${link.successfulDonations} gifts, ${formatCents(net)} after refunds and returns, all time.`;
  }

  const allowed = await resolveScopedDonorIds(auth, viewScope);
  if (allowed && !allowed.includes(record.id)) return null;
  const donor = await prisma.donor.findFirst({ where: { id: record.id, churchId: auth.churchId }, select: { name: true } });
  if (!donor) return null;
  const report = await queryDonorReport(auth, {
    reportType: "DONORS",
    dateRange: { key: "all" },
    sources: DEFAULT_SOURCE_TOGGLES,
    amountCalculation: "NET",
    columns: ["donorName"],
    filters: donor.name ? { search: donor.name } : {},
    sortBy: "LIFETIME_GIVING",
    sortDirection: "desc",
    page: 1,
    pageSize: MAX_AGGREGATED_DONORS,
  });
  const figures = report.rows.find((r) => r.donorId === record.id);
  const name = JSON.stringify(safeName(donor.name));
  if (!figures) return `Donor ${name}.`;
  return `Donor ${name}: ${formatCents(figures.lifetimeGivingCents)} in ${figures.donationCount} gifts all time (after refunds and returns), first gift ${day(figures.firstDonationDate)}, last gift ${day(figures.lastDonationDate)}.`;
}
