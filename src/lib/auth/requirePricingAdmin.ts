import { requireMfaVerifiedAdminSession } from "@/lib/auth/requireAdminSession";
import { ForbiddenError } from "@/lib/auth/errors";
import { prisma } from "@/lib/prisma";

/** Who may change what an organization is charged: the same staff who change other per-organization switches. */
export async function requirePricingAdmin() {
  const session = await requireMfaVerifiedAdminSession();
  if (session.role === "wgc_super_admin") return session;
  const admin = await prisma.user.findUnique({ where: { id: session.userId }, select: { permissionsJson: true } });
  const permissions = admin?.permissionsJson as Record<string, boolean> | null;
  if (session.role === "wgc_admin" && permissions?.canManageUsers === true) return session;
  throw new ForbiddenError("You do not have permission to change pricing.");
}
