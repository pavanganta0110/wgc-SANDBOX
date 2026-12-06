import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { startOfDayCentral, endOfDayCentral } from "@/lib/formatDateTimeCDT";

const PAGE_SIZE = 25;

// A date picked in a calendar field means that whole day in Central time.
const asDate = (value: string) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
const dayStart = (value: string) => startOfDayCentral(asDate(value));
const dayEnd = (value: string) => endOfDayCentral(asDate(value));

/**
 * Whole organization: counted in the database, because `distinct` would read every sent email into the server first.
 * A person limited to their own records (`scope`) has a small set, so it is read through the same `where` as the list
 * and can never count anyone else's emails.
 */
async function countDonorsReached(
  churchId: string,
  { category, status, search, from, to }: EmailLogsListFilters,
  scope: Prisma.OrgEmailLogWhereInput | null,
  where: Prisma.OrgEmailLogWhereInput
): Promise<number> {
  if (status && status !== "SENT") return 0;
  if (scope) {
    const rows = await prisma.orgEmailLog.findMany({ where: { ...where, status: "SENT", donorId: { not: null } }, select: { donorId: true }, distinct: ["donorId"] });
    return rows.length;
  }
  const like = search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : null;
  const rows = await prisma.$queryRaw<{ donors: number }[]>`
    SELECT COUNT(DISTINCT "donorId")::int AS donors FROM "OrgEmailLog"
    WHERE "churchId" = ${churchId} AND "status" = 'SENT' AND "donorId" IS NOT NULL
    ${category ? Prisma.sql`AND "category" = ${category}` : Prisma.empty}
    ${like ? Prisma.sql`AND ("recipientEmail" ILIKE ${like} OR "recipientName" ILIKE ${like})` : Prisma.empty}
    ${from ? Prisma.sql`AND "createdAt" >= ${dayStart(from)}` : Prisma.empty}
    ${to ? Prisma.sql`AND "createdAt" <= ${dayEnd(to)}` : Prisma.empty}`;
  return rows[0]?.donors ?? 0;
}

export interface EmailLogsListFilters {
  category?: string;
  status?: string;
  search?: string;
  from?: string;
  to?: string;
}

/**
 * Shared by both the merchant page (server-rendered) and the list API
 * route — one query definition, same pagination/summary shape either way.
 * The summary (totalSent / uniqueDonorsReached) is what answers "how many
 * donors has this actually gone to" for the current filter range.
 */
export async function loadEmailLogsList(
  churchId: string,
  filters: EmailLogsListFilters,
  /** From buildEmailLogScope(): null for the whole organization. */
  scope: Prisma.OrgEmailLogWhereInput | null,
  page = 1
) {
  const { category, status, search, from, to } = filters;

  const where: Prisma.OrgEmailLogWhereInput = {
    churchId,
    // AND, not a merged object: the search below also uses OR.
    ...(scope ? { AND: [scope] } : {}),
    ...(category ? { category } : {}),
    ...(status ? { status } : {}),
    ...(search
      ? {
          OR: [
            { recipientEmail: { contains: search, mode: "insensitive" } },
            { recipientName: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
    ...(from || to
      ? {
          createdAt: {
            ...(from ? { gte: dayStart(from) } : {}),
            ...(to ? { lte: dayEnd(to) } : {}),
          },
        }
      : {}),
  };

  const [logs, total, totalSent, distinctDonors] = await Promise.all([
    prisma.orgEmailLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
    prisma.orgEmailLog.count({ where }),
    prisma.orgEmailLog.count({ where: { ...where, status: "SENT" } }),
    countDonorsReached(churchId, filters, scope, where),
  ]);

  return {
    logs,
    total,
    page,
    pageSize: PAGE_SIZE,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    summary: { totalSent, uniqueDonorsReached: distinctDonors },
  };
}
