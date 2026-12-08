import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { allowedEmbeddedHrefs, limitEmbeddedMenuForRole } from "@/lib/partners/embeddedMenu";
import { prisma } from "@/lib/prisma";

/** Inside a partner's frame only the screens that partner shows can be offered. */
export async function loadEmbeddedMenu(auth: MerchantAuthContext): Promise<string[] | null> {
  if (!auth.embedded) return null;
  const church = await prisma.church.findUnique({ where: { id: auth.churchId }, select: { partnerId: true } });
  if (!church?.partnerId) return null;
  const partner = await prisma.partner.findUnique({ where: { id: church.partnerId }, select: { embeddedMenuJson: true } });
  return limitEmbeddedMenuForRole(allowedEmbeddedHrefs(partner?.embeddedMenuJson), auth.role);
}
