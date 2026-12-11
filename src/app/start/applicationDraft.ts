/**
 * Keeps a half-filled application in the visitor's own browser, so leaving the
 * Get Started form does not lose it. (WGC also keeps a copy from step 2 on, to
 * email a link to finish: see src/lib/onboarding/applicationDrafts.ts.)
 *
 * Tax IDs, SSNs, dates of birth and bank numbers are never written to storage.
 */

const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

const NEVER_SAVED = ["businessTaxId", "taxId", "dobYear", "dobMonth", "dobDay", "routingNumber", "accountNumber", "confirmAccountNumber"];

type Fields = Record<string, unknown>;

export interface ApplicationDraft {
  formData: Fields;
  associatedOwners: Fields[];
  hasBeneficialOwners: boolean | null;
}

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const withoutSensitiveFields = (draft: { formData: Fields; associatedOwners: Fields[] }) => ({
  formData: withoutSensitive(draft.formData),
  associatedOwners: draft.associatedOwners.map(withoutSensitive),
});

/** One draft per organization, so a partner's links for different organizations never mix. */
export const draftKey = (partnerCode: string | null, partnerReference: string | null) =>
  `wgc_application_draft:${partnerCode ?? ""}:${partnerReference ?? ""}`;

const withoutSensitive = (fields: Fields): Fields => Object.fromEntries(Object.entries(fields).filter(([name]) => !NEVER_SAVED.includes(name)));

// Storage can be missing or blocked (private windows, third-party frames). The form still works then.

export function saveDraft(storage: () => DraftStorage, key: string, draft: ApplicationDraft, now = Date.now()): void {
  try {
    storage().setItem(
      key,
      JSON.stringify({
        savedAt: now,
        formData: withoutSensitive(draft.formData),
        associatedOwners: draft.associatedOwners.map(withoutSensitive),
        hasBeneficialOwners: draft.hasBeneficialOwners,
      })
    );
  } catch {}
}

export function loadDraft(storage: () => DraftStorage, key: string, now = Date.now()): ApplicationDraft | null {
  try {
    const raw = storage().getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!saved?.formData || typeof saved.savedAt !== "number" || now - saved.savedAt > KEEP_MS) {
      storage().removeItem(key);
      return null;
    }
    // The sensitive boxes come back empty, so they must exist on every owner.
    const blank = Object.fromEntries(["dobYear", "dobMonth", "dobDay", "taxId"].map((name) => [name, ""]));
    return {
      formData: withoutSensitive(saved.formData),
      associatedOwners: Array.isArray(saved.associatedOwners) ? saved.associatedOwners.map((o: Fields) => ({ ...o, ...blank })) : [],
      hasBeneficialOwners: typeof saved.hasBeneficialOwners === "boolean" ? saved.hasBeneficialOwners : null,
    };
  } catch {
    return null;
  }
}

export function clearDraft(storage: () => DraftStorage, key: string): void {
  try {
    storage().removeItem(key);
  } catch {}
}
