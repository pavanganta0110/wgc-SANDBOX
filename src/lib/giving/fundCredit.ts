import { prisma } from "@/lib/prisma";

/** The team member as a credit target: an enabled user of this organization, or null. */
export async function findCreditableUser(churchId: string, userId: string): Promise<{ id: string } | null> {
  return prisma.user.findFirst({ where: { id: userId, churchId, disabledAt: null }, select: { id: true } });
}

/**
 * Who is credited for a gift made through a giving link: the fundraiser assigned
 * to the fund the gift goes to, otherwise the link's own attribution
 * (`linkUserId`). A fundraiser who has since been disabled or has left the
 * organization is skipped, so credit falls back to the link.
 *
 * `fundId` must be the server-resolved fund (resolveDonorSelectedFund), never a
 * client value. Call before charging, and snapshot the result on the Payment or
 * FinixSubscription: changing a fund's fundraiser never moves earlier gifts.
 */
export async function resolveFundCreditedUserId(churchId: string, fundId: string | null, linkUserId: string | null): Promise<string | null> {
  if (!fundId) return linkUserId;
  const fund = await prisma.fund.findFirst({ where: { id: fundId, churchId }, select: { creditedUserId: true } });
  if (!fund?.creditedUserId) return linkUserId;
  const user = await findCreditableUser(churchId, fund.creditedUserId);
  return user?.id ?? linkUserId;
}
