import { describe, it, expect } from "vitest";
import { clearDraft, draftKey, loadDraft, saveDraft } from "../applicationDraft";

function memory() {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
  return { map, get: () => storage };
}

const draft = {
  formData: {
    organizationName: "Grace",
    contactEmail: "a@example.org",
    businessTaxId: "12-3456789",
    taxId: "123-45-6789",
    dobYear: "1980",
    dobMonth: "4",
    dobDay: "2",
    routingNumber: "011000015",
    accountNumber: "000123456789",
    confirmAccountNumber: "000123456789",
  },
  associatedOwners: [{ firstName: "Sam", taxId: "987-65-4321", dobYear: "1975" }],
  hasBeneficialOwners: true,
};
const key = draftKey(null, null);

describe("application draft", () => {
  it("brings back what was typed", () => {
    const s = memory();
    saveDraft(s.get, key, draft);
    const loaded = loadDraft(s.get, key)!;
    expect(loaded.formData).toEqual({ organizationName: "Grace", contactEmail: "a@example.org" });
    expect(loaded.associatedOwners[0]).toMatchObject({ firstName: "Sam", taxId: "", dobYear: "" });
    expect(loaded.hasBeneficialOwners).toBe(true);
  });

  it("never writes tax IDs, birth dates or bank numbers", () => {
    const s = memory();
    saveDraft(s.get, key, draft);
    const raw = s.map.get(key)!;
    for (const secret of ["12-3456789", "123-45-6789", "987-65-4321", "1980", "1975", "011000015", "000123456789"]) {
      expect(raw).not.toContain(secret);
    }
  });

  it("forgets a draft after 30 days", () => {
    const s = memory();
    saveDraft(s.get, key, draft, 0);
    expect(loadDraft(s.get, key, 31 * 24 * 60 * 60 * 1000)).toBeNull();
    expect(s.map.size).toBe(0);
  });

  it("keeps each organization's draft separate and can clear it", () => {
    const s = memory();
    saveDraft(s.get, draftKey("code", "loc_1"), draft);
    expect(loadDraft(s.get, draftKey("code", "loc_2"))).toBeNull();
    clearDraft(s.get, draftKey("code", "loc_1"));
    expect(loadDraft(s.get, draftKey("code", "loc_1"))).toBeNull();
  });

  it("does nothing when storage is blocked or the data is broken", () => {
    const blocked = () => {
      throw new Error("SecurityError");
    };
    expect(() => saveDraft(blocked, key, draft)).not.toThrow();
    expect(loadDraft(blocked, key)).toBeNull();
    const s = memory();
    s.map.set(key, "not json");
    expect(loadDraft(s.get, key)).toBeNull();
  });
});
