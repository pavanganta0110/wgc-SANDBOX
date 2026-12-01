import { describe, it, expect } from "vitest";
import { buildApplicationSummary, finixRequestsFrom, type SummarySource } from "../applicationSummary";

const base: SummarySource = {
  organizationName: "Grace Church", legalBusinessName: "Grace Church Inc", doingBusinessAs: null, businessType: "NON_PROFIT", ownershipType: "PRIVATE",
  website: "https://grace.org", businessDescription: null, contactName: "Pat Doe", contactEmail: "pat@grace.org", contactPhone: "555-0100",
  businessAddressLine1: "1 Main St", businessAddressLine2: null, businessCity: "Springfield", businessState: "MO", businessPostalCode: "65801",
  principalFirstName: "Pat", principalLastName: "Doe", principalTitle: "Pastor", principalEmail: null, principalPhone: null, principalOwnershipPercentage: 100,
  businessTaxIdProvided: true, principalTaxIdProvided: true, bankName: "First Bank", bankAccountType: "CHECKING", bankLast4: "6789",
  documents: [{ documentType: "BANK_LETTER", fileName: "letter.pdf", uploadStatus: "UPLOADED" }, { documentType: "OTHER", fileName: "bad.pdf", uploadStatus: "FAILED" }],
};

describe("what the administrator submitted", () => {
  it("shows what they typed, with sensitive items only as provided or the last four digits", () => {
    const text = JSON.stringify(buildApplicationSummary(base));
    expect(text).toContain("Grace Church Inc");
    expect(text).toContain("1 Main St, Springfield, MO 65801");
    expect(text).toContain("First Bank, Checking, ending 6789");
    expect(text).toContain("Provided");
    expect(text).toContain("letter.pdf");
    expect(text).not.toContain("bad.pdf");
  });

  it("leaves out empty fields and empty sections", () => {
    const sections = buildApplicationSummary({ ...base, bankName: null, bankAccountType: null, bankLast4: null, documents: [] });
    expect(sections.map((s) => s.title)).toEqual(["Organization", "Contact", "Principal"]);
    expect(JSON.stringify(sections)).not.toContain("DOB");
  });
});

describe("what Finix is asking for", () => {
  it("lists each document and correction in Finix's own terms, with the underwriter's note", () => {
    const codes = {
      outcomes: [
        { outcome_message: "Please send the board list", remediation_details: { type: "FILE_UPLOAD", file_type: "ENHANCED_DUE_DILIGENCE_DOCUMENT" } },
        { outcome_message: "Website does not load", remediation_details: { type: "UPDATE_DATA", field_name: "entity.url" } },
      ],
    };
    expect(finixRequestsFrom(codes)).toEqual([
      { kind: "file", title: "Upload: Enhanced due diligence document", note: "Please send the board list" },
      { kind: "data", title: "Update: url", note: "Website does not load" },
    ]);
  });

  it("is empty when there is nothing structured", () => {
    expect(finixRequestsFrom(null)).toEqual([]);
  });
});
