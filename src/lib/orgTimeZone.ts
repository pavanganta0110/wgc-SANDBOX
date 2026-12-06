import { prisma } from "@/lib/prisma";
import { CENTRAL_TIME_ZONE } from "@/lib/formatDateTimeCDT";
import { isValidTimeZone } from "@/lib/eventRegistration/timezone";

/** The organization's own time zone from General Settings; Central when it has none or an unknown one. */
export async function getOrgTimeZone(churchId: string): Promise<string> {
  try {
    const church = await prisma.church.findUnique({ where: { id: churchId }, select: { timezone: true } });
    return church?.timezone && isValidTimeZone(church.timezone) ? church.timezone : CENTRAL_TIME_ZONE;
  } catch (err) {
    console.error("Failed to read the organization time zone:", err);
    return CENTRAL_TIME_ZONE;
  }
}
