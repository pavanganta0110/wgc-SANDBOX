import crypto from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** Server side of "save my application and finish later". See model OnboardingDraft. */

export const DRAFT_LINK_DAYS = 30;

/**
 * The only fields ever stored. An allow-list, so tax IDs, SSNs, birth dates, bank numbers and
 * passcodes are dropped even if a browser sends them.
 */
const FORM_FIELDS = [
  "organizationName", "organizationType", "contactName", "contactEmail", "contactPhone", "website",
  "legalBusinessName", "doingBusinessAs", "businessPhone", "businessAddressLine1", "businessAddressLine2",
  "businessCity", "businessState", "businessPostalCode", "businessCountry", "businessDescription", "mcc",
  "defaultStatementDescriptor", "incorporationYear", "incorporationMonth", "incorporationDay",
  "annualCardVolume", "annualAchVolume", "averageCardTransferAmount", "averageAchTransferAmount",
  "maxTransactionAmount", "achMaxTransactionAmount", "ecommercePercentage", "cardPresentPercentage",
  "mailOrderTelephoneOrderPercentage", "businessToBusinessPercentage", "businessToConsumerPercentage",
  "otherVolumePercentage", "refundPolicy", "hasAcceptedCreditCardsPreviously",
  "firstName", "lastName", "title", "email", "phone", "ownershipPercentage",
  "personalAddressLine1", "personalAddressLine2", "personalCity", "personalState", "personalPostalCode", "personalCountry",
  "accountHolderName", "accountType", "bankCountry", "currency",
];
const OWNER_FIELDS = ["firstName", "lastName", "title", "email", "phone", "ownershipPercentage", "addressLine1", "addressLine2", "city", "state", "postalCode", "country"];

type Clean = Record<string, string | number | boolean>;

function pick(source: unknown, allowed: string[]): Clean {
  const out: Clean = {};
  if (!source || typeof source !== "object") return out;
  for (const name of allowed) {
    const value = (source as Record<string, unknown>)[name];
    if (typeof value === "string") out[name] = value.slice(0, 500);
    else if (typeof value === "number" || typeof value === "boolean") out[name] = value;
  }
  return out;
}

const text = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

export const hashDraftToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
export const newDraftToken = () => crypto.randomBytes(24).toString("base64url");

const byToken = (token: string): Prisma.OnboardingDraftWhereInput => {
  const hash = hashDraftToken(token);
  return { OR: [{ editTokenHash: hash }, { emailTokenHash: hash }] };
};

const linkCutoff = (now: Date) => new Date(now.getTime() - DRAFT_LINK_DAYS * 24 * 60 * 60 * 1000);

export interface DraftInput {
  token?: unknown;
  step?: unknown;
  formData?: unknown;
  associatedOwners?: unknown;
  hasBeneficialOwners?: unknown;
  partnerCode?: unknown;
  partnerReference?: unknown;
}

/** Saves progress and returns the token to save with next time. Null when there is no usable email yet. */
export async function saveApplicationDraft(input: DraftInput, now = new Date()): Promise<string | null> {
  const formData = pick(input.formData, FORM_FIELDS);
  const email = String(formData.contactEmail ?? "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;

  const owners = Array.isArray(input.associatedOwners) ? input.associatedOwners.slice(0, 10).map((o) => pick(o, OWNER_FIELDS)) : [];
  const step = Math.min(6, Math.max(1, Math.trunc(Number(input.step)) || 1));
  const fields = {
    email,
    organizationName: text(formData.organizationName, 200) ?? text(formData.legalBusinessName, 200),
    contactName: text(formData.contactName, 200),
    contactPhone: text(formData.contactPhone, 40),
    data: { formData, associatedOwners: owners, hasBeneficialOwners: typeof input.hasBeneficialOwners === "boolean" ? input.hasBeneficialOwners : null },
    lastActivityAt: now,
  };

  const token = text(input.token, 100);
  if (token) {
    const existing = await prisma.onboardingDraft.findFirst({
      where: { ...byToken(token), completedAt: null, createdAt: { gt: linkCutoff(now) } },
      select: { id: true, step: true },
    });
    if (existing) {
      await prisma.onboardingDraft.update({ where: { id: existing.id }, data: { ...fields, step: Math.max(step, existing.step) } });
      return token;
    }
  }

  const fresh = newDraftToken();
  await prisma.onboardingDraft.create({
    data: {
      ...fields,
      step,
      partnerCode: text(input.partnerCode, 60),
      partnerReference: text(input.partnerReference, 120),
      editTokenHash: hashDraftToken(fresh),
      createdAt: now,
    },
  });
  return fresh;
}

/** What was saved, for someone holding the token. Null once submitted or after 30 days. */
export async function loadApplicationDraft(token: unknown, now = new Date()) {
  const value = text(token, 100);
  if (!value) return null;
  const draft = await prisma.onboardingDraft.findFirst({
    where: { ...byToken(value), completedAt: null, createdAt: { gt: linkCutoff(now) } },
    select: { data: true },
  });
  return draft?.data ?? null;
}

/** Called after a successful submission, so no reminder follows. Never fails the submission. */
export async function completeApplicationDrafts(contactEmail: unknown, token: unknown): Promise<void> {
  try {
    const email = typeof contactEmail === "string" ? contactEmail.trim().toLowerCase() : "";
    const value = text(token, 100);
    const match: Prisma.OnboardingDraftWhereInput[] = [...(email ? [{ email }] : []), ...(value ? [byToken(value)] : [])];
    if (!match.length) return;
    await prisma.onboardingDraft.updateMany({ where: { completedAt: null, OR: match }, data: { completedAt: new Date() } });
  } catch (err) {
    console.error("ONBOARDING_DRAFT_COMPLETE_FAILED", err instanceof Error ? err.message : err);
  }
}
