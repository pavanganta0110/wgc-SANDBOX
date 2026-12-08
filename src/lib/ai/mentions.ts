/** Donor and giving link names for the "@" picker. Shown to the user only; same permissions and scope as the screens. */
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { buildGivingLinkListScope } from "@/lib/auth/scopes";
import { resolveViewScope } from "@/lib/auth/viewScope";
import { prisma } from "@/lib/prisma";
import { queryDonorReport } from "@/lib/reporting/donorReport";
import { DEFAULT_SOURCE_TOGGLES } from "@/lib/reporting/types";
import { safeName } from "./chatTools";
import { screensFor } from "./screens";

export interface Mention {
  type: "donor" | "giving_link";
  name: string;
  detail: string;
}

export async function searchMentions(auth: MerchantAuthContext, embeddedMenu: string[] | null, query: string): Promise<Mention[]> {
  const search = query.trim().slice(0, 40);
  if (search.length < 2) return [];
  const screens = new Set(screensFor(auth, embeddedMenu).map((s) => s.href));
  const found: Mention[] = [];

  if (screens.has("/merchant/donors")) {
    const donors = await queryDonorReport(auth, {
      reportType: "DONORS",
      dateRange: { key: "all" },
      sources: DEFAULT_SOURCE_TOGGLES,
      amountCalculation: "NET",
      columns: ["donorName"],
      filters: { search },
      sortBy: "LIFETIME_GIVING",
      sortDirection: "desc",
      page: 1,
      pageSize: 5,
    });
    for (const d of donors.rows) {
      const name = safeName(d.donorName);
      if (name === "Unnamed donor" || found.some((f) => f.name.toLowerCase() === name.toLowerCase())) continue;
      found.push({ type: "donor", name, detail: "Donor" });
    }
  }

  if (screens.has("/merchant/giving-links")) {
    const links = await prisma.givingLink.findMany({
      where: {
        AND: [
          buildGivingLinkListScope(auth, await resolveViewScope(auth)),
          { status: { not: "ARCHIVED" } },
          { OR: [{ internalName: { contains: search, mode: "insensitive" } }, { publicTitle: { contains: search, mode: "insensitive" } }] },
        ],
      },
      select: { internalName: true },
      take: 5,
    });
    for (const l of links) found.push({ type: "giving_link", name: l.internalName, detail: "Giving link" });
  }
  return found;
}
