import { extractFileUploadRequests, extractUpdateDataRequests } from "@/lib/finix/parseVerificationOutcomes";

/**
 * A read-only summary of what an organization's administrator submitted, for the partner's frame. Only
 * what they typed in themselves and would recognize: never a tax ID, date of birth, full bank account
 * number or anything Finix or WGC computed. Sensitive items show only that they were provided (or the
 * last four digits of the bank account).
 */

export interface SummaryRow {
  label: string;
  value: string;
}
export interface SummarySection {
  title: string;
  rows: SummaryRow[];
}

export interface SummarySource {
  organizationName: string;
  legalBusinessName: string | null;
  doingBusinessAs: string | null;
  businessType: string | null;
  ownershipType: string | null;
  website: string | null;
  businessDescription: string | null;
  contactName: string;
  contactEmail: string;
  contactPhone: string | null;
  businessAddressLine1: string | null;
  businessAddressLine2: string | null;
  businessCity: string | null;
  businessState: string | null;
  businessPostalCode: string | null;
  principalFirstName: string | null;
  principalLastName: string | null;
  principalTitle: string | null;
  principalEmail: string | null;
  principalPhone: string | null;
  principalOwnershipPercentage: number | null;
  businessTaxIdProvided: boolean;
  principalTaxIdProvided: boolean;
  bankName: string | null;
  bankAccountType: string | null;
  bankLast4: string | null;
  documents: { documentType: string; fileName: string; uploadStatus: string }[];
}

const clean = (v: string | number | null | undefined): string => (v == null ? "" : String(v).trim());
const words = (v: string): string => v.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

function section(title: string, rows: Array<[string, string]>): SummarySection | null {
  const kept = rows.filter(([, value]) => value).map(([label, value]) => ({ label, value }));
  return kept.length ? { title, rows: kept } : null;
}

export function buildApplicationSummary(a: SummarySource): SummarySection[] {
  const address = [clean(a.businessAddressLine1), clean(a.businessAddressLine2), [clean(a.businessCity), [clean(a.businessState), clean(a.businessPostalCode)].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean).join(", ");
  const principalName = [clean(a.principalFirstName), clean(a.principalLastName)].filter(Boolean).join(" ");
  const bank = [clean(a.bankName), clean(a.bankAccountType) ? words(clean(a.bankAccountType)) : "", clean(a.bankLast4) ? `ending ${clean(a.bankLast4)}` : ""].filter(Boolean).join(", ");
  const uploaded = a.documents.filter((d) => d.uploadStatus !== "FAILED");

  return [
    section("Organization", [
      ["Name", clean(a.organizationName)],
      ["Legal name", clean(a.legalBusinessName)],
      ["Doing business as", clean(a.doingBusinessAs)],
      ["Business type", clean(a.businessType) ? words(clean(a.businessType)) : ""],
      ["Ownership", clean(a.ownershipType) ? words(clean(a.ownershipType)) : ""],
      ["Website", clean(a.website)],
      ["What it does", clean(a.businessDescription)],
      ["Address", address],
      ["Tax ID", a.businessTaxIdProvided ? "Provided" : ""],
    ]),
    section("Contact", [
      ["Name", clean(a.contactName)],
      ["Email", clean(a.contactEmail)],
      ["Phone", clean(a.contactPhone)],
    ]),
    section("Principal", [
      ["Name", principalName],
      ["Title", clean(a.principalTitle)],
      ["Email", clean(a.principalEmail)],
      ["Phone", clean(a.principalPhone)],
      ["Ownership", a.principalOwnershipPercentage != null ? `${a.principalOwnershipPercentage}%` : ""],
      ["Tax ID", a.principalTaxIdProvided ? "Provided" : ""],
    ]),
    section("Bank account", [["Account", bank]]),
    section("Documents", uploaded.map((d): [string, string] => [words(d.documentType), d.fileName])),
  ].filter((s): s is SummarySection => s !== null);
}

export interface FinixRequest {
  kind: "file" | "data";
  /** What Finix asked for, in Finix's own terms. */
  title: string;
  /** The underwriter's note for it, when Finix gave one. */
  note: string | null;
}

/** Exactly what Finix is asking for, from the verification's own requests, named the way Finix names them. */
export function finixRequestsFrom(codes: unknown): FinixRequest[] {
  const files = extractFileUploadRequests(codes).map((r): FinixRequest => ({ kind: "file", title: `Upload: ${words(r.fileType)}`, note: r.message }));
  const data = extractUpdateDataRequests(codes).map((r): FinixRequest => ({ kind: "data", title: r.fieldName ? `Update: ${r.fieldName.replace(/^entity\./, "").replace(/_/g, " ")}` : "Update information", note: r.message }));
  return [...files, ...data];
}
