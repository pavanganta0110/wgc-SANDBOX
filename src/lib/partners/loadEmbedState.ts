import { prisma } from "@/lib/prisma";
import { onboardingStage, requestedItemsList } from "./onboardingStages";
import { buildApplicationSummary, finixRequestsFrom, type FinixRequest, type SummarySection } from "./applicationSummary";

/**
 * What the partner's iframe shows for one of its organizations. Only ever called with a
 * partnerId and reference read from a verified embed link, and every lookup is scoped by
 * both, so one partner's frame can never show another partner's organization.
 */
export type PartnerEmbedState =
  | { kind: "form" }
  | { kind: "pending"; stage: "submitted" | "under_review"; organizationName: string; summary: SummarySection[] }
  | { kind: "information_required"; organizationName: string; items: string[]; finixRequests: FinixRequest[]; summary: SummarySection[] }
  | { kind: "setting_up"; organizationName: string }
  | { kind: "ready"; churchId: string; organizationName: string }
  | { kind: "rejected"; organizationName: string }
  | { kind: "failed"; organizationName: string };

/**
 * Guard against a duplicate organization. When the partner's id for an organization (a CRM
 * location) has nothing behind it yet, but the same partner already has exactly one
 * organization with no reference whose team or contact is the person looking at the frame, that
 * organization is the one: attach the reference to it instead of showing a second application.
 * Scoped to the partner, only ever fills an empty reference, and does nothing when the match
 * is not exactly one organization.
 */
async function linkExistingOrganization(partnerId: string, reference: string, email: string | null | undefined): Promise<{ id: string; name: string } | null> {
  const address = email?.trim().toLowerCase();
  if (!address) return null;
  const members = await prisma.user.findMany({
    where: { email: { equals: address, mode: "insensitive" }, disabledAt: null, churchId: { not: null } },
    select: { churchId: true },
    take: 20,
  });
  const teamChurchIds = members.map((m) => m.churchId).filter((id): id is string => !!id);
  const candidates = await prisma.church.findMany({
    where: {
      partnerId,
      partnerReference: null,
      status: "ACTIVE",
      OR: [{ id: { in: teamChurchIds } }, { primaryContactEmail: { equals: address, mode: "insensitive" } }],
    },
    select: { id: true, name: true },
    take: 2,
  });
  if (candidates.length !== 1) return null;
  try {
    const linked = await prisma.church.updateMany({ where: { id: candidates[0].id, partnerId, partnerReference: null }, data: { partnerReference: reference } });
    return linked.count === 1 ? candidates[0] : null;
  } catch {
    return null; // the reference was claimed in the meantime
  }
}

/**
 * The organization this person is on, when it is one of THIS partner's. Used by partners whose people sign in by
 * email code: the page follows the person, not the CRM account they happened to open it from, so someone always
 * sees their own organization. Emails are unique across WGC. Null when the email is missing, on nobody's team,
 * disabled, or on another partner's organization, and the page then follows the CRM account as before.
 */
export async function findOrganizationForEmail(partnerId: string, email: string | null | undefined): Promise<PartnerEmbedState | null> {
  const address = email?.trim().toLowerCase();
  if (!address || address.length > 254) return null;
  const user = await prisma.user.findFirst({
    where: { email: { equals: address, mode: "insensitive" }, role: { in: ["owner", "admin", "fundraiser", "viewer"] }, disabledAt: null, churchId: { not: null } },
    select: { churchId: true },
  });
  if (!user?.churchId) return null;
  const church = await prisma.church.findFirst({ where: { id: user.churchId, partnerId, status: "ACTIVE" }, select: { id: true, name: true } });
  return church ? { kind: "ready", churchId: church.id, organizationName: church.name } : null;
}

export async function loadPartnerEmbedState(partnerId: string, reference: string, email?: string | null): Promise<PartnerEmbedState> {
  // An organization that exists is the one thing that decides "ready", whatever the application says.
  const church = await prisma.church.findFirst({
    where: { partnerId, partnerReference: reference },
    select: { id: true, name: true },
  });
  if (church) return { kind: "ready", churchId: church.id, organizationName: church.name };

  const app = await prisma.onboardingApplication.findFirst({
    where: { partnerId, partnerReference: reference },
    orderBy: { createdAt: "desc" },
    select: {
      status: true,
      onboardingStatus: true,
      submittedAt: true,
      organizationName: true,
      legalBusinessName: true,
      updateRequestedItems: true,
      updateRequestedCodes: true,
      doingBusinessAs: true,
      businessType: true,
      ownershipType: true,
      website: true,
      businessDescription: true,
      contactName: true,
      contactEmail: true,
      contactPhone: true,
      businessAddressLine1: true,
      businessAddressLine2: true,
      businessCity: true,
      businessState: true,
      businessPostalCode: true,
      principalFirstName: true,
      principalLastName: true,
      principalTitle: true,
      principalEmail: true,
      principalPhone: true,
      principalOwnershipPercentage: true,
      businessTaxIdProvided: true,
      principalTaxIdProvided: true,
      bankName: true,
      bankAccountType: true,
      bankLast4: true,
      documents: { select: { documentType: true, fileName: true, uploadStatus: true }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!app) {
    const existing = await linkExistingOrganization(partnerId, reference, email);
    return existing ? { kind: "ready", churchId: existing.id, organizationName: existing.name } : { kind: "form" };
  }

  const organizationName = app.legalBusinessName || app.organizationName;
  const stage = onboardingStage(app);
  const summary = buildApplicationSummary({ ...app, documents: app.documents ?? [] });
  switch (stage) {
    case "draft":
      return { kind: "form" };
    case "submitted":
    case "under_review":
      return { kind: "pending", stage, organizationName, summary };
    case "information_required":
      return { kind: "information_required", organizationName, items: requestedItemsList(app.updateRequestedItems), finixRequests: finixRequestsFrom(app.updateRequestedCodes), summary };
    case "approved":
      return { kind: "setting_up", organizationName };
    case "rejected":
      return { kind: "rejected", organizationName };
    case "failed":
      return { kind: "failed", organizationName };
  }
}
