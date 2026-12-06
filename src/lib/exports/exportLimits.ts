import { NextResponse } from "next/server";

/**
 * An export is complete or it is refused with a message. It never stops quietly at a row cap: totals that are missing
 * rows look correct and are not.
 */
export const MAX_EXPORT_ROWS = 100_000;
export const MAX_PDF_ROWS = 5_000;

export class ExportTooLargeError extends Error {}

export function assertExportComplete(rowCount: number, limit: number = MAX_EXPORT_ROWS) {
  if (rowCount > limit) {
    throw new ExportTooLargeError(`This export has more than ${limit.toLocaleString("en-US")} rows. Choose a shorter date range and export in parts.`);
  }
}

export function exportTooLargeResponse(err: unknown) {
  if (err instanceof ExportTooLargeError) return NextResponse.json({ error: err.message }, { status: 413 });
  throw err;
}
