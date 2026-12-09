/**
 * "A fundraiser sees only their own": the one-record and non-money checks that the list scopes in scopes.ts don't
 * cover. Viewing as a teammate narrows the same way.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { MerchantAuthContext } from "./requireMerchantSession";
import { hasPermission } from "./permissions";
import { viewedContext } from "./pageAccess";
import { resolveScopedDonorIds, resolveScopedUserId } from "./scopes";
import { resolveViewScope } from "./viewScope";

/** For anything that cannot be cut down to one person's records, such as a donor's tax statement. */
export async function seesWholeOrganization(auth: MerchantAuthContext): Promise<boolean> {
  return resolveScopedUserId(auth, await resolveViewScope(auth)) === null;
}

export async function canSeeDonor(auth: MerchantAuthContext, donorId: string): Promise<boolean> {
  const ids = await resolveScopedDonorIds(auth, await resolveViewScope(auth));
  return ids === null || ids.includes(donorId);
}

/** A fundraiser who was not asked to run events or check guests in sees only their own events and auctions. */
const ownEventsOnly = (a: MerchantAuthContext) => a.role === "fundraiser" && !hasPermission(a, "canManageEvents") && !hasPermission(a, "canManageEventAttendees");

async function limitedTo(auth: MerchantAuthContext): Promise<string | null> {
  if (ownEventsOnly(auth)) return auth.userId;
  const viewed = await viewedContext(auth);
  return viewed !== auth && ownEventsOnly(viewed) ? viewed.userId : null;
}

/** Their own events: ones they created, or whose payment page they own. */
export async function eventVisibilityWhere(auth: MerchantAuthContext): Promise<Prisma.EventWhereInput> {
  const userId = await limitedTo(auth);
  if (!userId) return {};
  const links = await prisma.givingLink.findMany({ where: { churchId: auth.churchId, ownerUserId: userId }, select: { id: true } });
  return { OR: [{ createdByUserId: userId }, { givingLinkId: { in: links.map((l) => l.id) } }] };
}

export async function auctionVisibilityWhere(auth: MerchantAuthContext): Promise<Prisma.AuctionWhereInput> {
  const userId = await limitedTo(auth);
  return userId ? { createdByUserId: userId } : {};
}
