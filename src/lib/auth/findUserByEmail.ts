import { prisma } from "@/lib/prisma";

/**
 * Finds a login account by email, ignoring capitals and surrounding spaces.
 *
 * New accounts are saved in lower case, but some older ones are not, so a
 * miss falls back to a case-insensitive search. That search is an ILIKE,
 * where "_" and "%" are wildcards, so every hit is compared again here: a
 * typed wildcard can never resolve to somebody else's account.
 */
export async function findUserByEmail(input: string) {
  const email = input.trim().toLowerCase();
  if (!email) return null;

  const exact = await prisma.user.findUnique({ where: { email } });
  if (exact) return exact;

  const found = await prisma.user.findMany({ where: { email: { equals: email, mode: "insensitive" } } });
  const matches = found.filter((user) => user.email.toLowerCase() === email);
  return matches.length === 1 ? matches[0] : null;
}
