import { prisma } from "@/lib/prisma";
import { normalizeEmail } from "@/lib/donors/donorContact";

export const AUDIENCES = {
  OWNERS_ALL: "Every direct organization's owner",
  OWNERS_WITH_CARD: "Owners whose organization has a card on its WGC subscription",
  OWNERS_NO_CARD: "Owners whose organization has no card on its WGC subscription",
} as const;
export type Audience = keyof typeof AUDIENCES;

export const isAudience = (v: unknown): v is Audience => typeof v === "string" && Object.hasOwn(AUDIENCES, v);

export type Person = { email: string; name: string | null; organizationId: string; organizationName: string };

/**
 * Who an announcement goes to: the owner of each active organization that WGC bills directly (partner-billed
 * organizations are never included), one row per address, never an address that opted out or a disabled user.
 */
export async function loadAudience(audience: Audience): Promise<Person[]> {
  const churches = await prisma.church.findMany({ where: { status: "ACTIVE", partnerId: null }, select: { id: true, name: true } });
  const churchName = new Map(churches.map((c) => [c.id, c.name]));
  const owners = await prisma.user.findMany({
    where: { role: "owner", disabledAt: null, churchId: { in: churches.map((c) => c.id) } },
    select: { email: true, name: true, churchId: true },
    orderBy: { createdAt: "asc" },
  });
  const cards = await prisma.wgcBillingAccount.findMany({
    where: { organizationId: { in: owners.map((o) => o.churchId as string) }, status: "ACTIVE", billingPaymentInstrumentId: { not: null } },
    select: { organizationId: true },
  });
  const hasCard = new Set(cards.map((c) => c.organizationId));
  const optedOut = new Set((await prisma.announcementOptOut.findMany({ select: { normalizedEmail: true } })).map((o) => o.normalizedEmail));

  const seen = new Set<string>();
  const people: Person[] = [];
  for (const o of owners) {
    const email = normalizeEmail(o.email);
    if (!email || seen.has(email) || optedOut.has(email)) continue;
    const card = hasCard.has(o.churchId as string);
    if (audience === "OWNERS_WITH_CARD" && !card) continue;
    if (audience === "OWNERS_NO_CARD" && card) continue;
    seen.add(email);
    people.push({ email, name: o.name, organizationId: o.churchId as string, organizationName: churchName.get(o.churchId as string) ?? "your organization" });
  }
  return people;
}
