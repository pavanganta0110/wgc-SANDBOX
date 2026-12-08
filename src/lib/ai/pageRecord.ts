/** The record a dashboard address is showing, for "ask about this page". Used by the browser and the server. */
export type PageRecord = { kind: "donor" | "giving_link"; id: string };

const NOT_RECORDS = new Set(["matches", "annual-statements", "create"]);

export function pageRecord(path: unknown): PageRecord | null {
  if (typeof path !== "string") return null;
  // The donors list opens a donor beside the table, as ?id=.
  const beside = path.match(/^\/merchant\/donors\?id=([A-Za-z0-9_-]{1,64})$/);
  if (beside) return { kind: "donor", id: beside[1] };
  const match = path.match(/^\/merchant\/(donors|giving-links)\/([A-Za-z0-9_-]{1,64})\/?$/);
  if (!match || NOT_RECORDS.has(match[2])) return null;
  return { kind: match[1] === "donors" ? "donor" : "giving_link", id: match[2] };
}
