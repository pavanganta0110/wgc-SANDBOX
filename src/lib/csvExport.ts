/**
 * Neutralizes spreadsheet-formula injection: a CSV cell starting with
 * =, +, -, or @ is interpreted as a formula by Excel/Google Sheets/etc.
 * when the file is opened, which can execute attacker-controlled content
 * (e.g. a donor name of `=HYPERLINK(...)` from an imported CSV row).
 * Prefixing with a leading apostrophe forces spreadsheet apps to treat the
 * cell as plain text while leaving the value visually unchanged for anyone
 * reading the raw CSV or re-importing it as data (the apostrophe is a
 * formatting hint, not a literal character, once opened as a spreadsheet).
 *
 * Purely additive — existing callers of buildCsvExport are unaffected
 * unless they opt in by calling this from their own column `value`
 * functions, same as the external-donations export does.
 */
export function sanitizeCsvFormulaValue(value: string): string {
  if (/^[=+\-@]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

function csvEscape(value: string): string {
  if (value.includes(",") || value.includes('"') || value.includes("\n")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export type CsvColumn<T> = {
  header: string;
  value: (row: T) => string;
  // Column is only included when the exporting session's mask level allows it —
  // wired up per-export by the caller once role-based PII masking lands.
  requiresUnmasked?: boolean;
  // Opt-in for money columns the exporter itself formats (e.g. "-2.55"): a
  // value that is strictly a plain number is written as-is so a negative
  // amount stays a number in the spreadsheet instead of being forced to
  // text by the formula guard. Anything else in the column is still sanitized.
  numeric?: boolean;
};

const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

export function buildCsvExport<T>(
  rows: T[],
  columns: CsvColumn<T>[],
  options: { maskLevel?: "none" | "partial" | "full" } = {}
): string {
  const visibleColumns =
    options.maskLevel === "full" ? columns.filter((c) => !c.requiresUnmasked) : columns;

  const lines = [visibleColumns.map((c) => csvEscape(c.header)).join(",")];
  for (const row of rows) {
    // Applied centrally here (not left to each caller) so every export
    // built on buildCsvExport is covered automatically — confirmed via
    // security review that most of the 13+ callers of this function never
    // called sanitizeCsvFormulaValue themselves, leaving donor-controlled
    // free text (name, email, phone, notes — entered on the public,
    // unauthenticated donate form) to land unsanitized in a cell an admin
    // later opens in Excel/Sheets. Headers are never attacker-controlled,
    // so only row values need this.
    lines.push(
      visibleColumns
        .map((c) => {
          const value = c.value(row);
          return csvEscape(c.numeric && PLAIN_NUMBER.test(value) ? value : sanitizeCsvFormulaValue(value));
        })
        .join(",")
    );
  }
  return lines.join("\n");
}

const CHUNK = 256 * 1024;

function inChunks(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(at, (at += CHUNK)));
    },
  });
}

export function csvResponse(csv: string, filename: string) {
  return new Response(csv.length > CHUNK ? inChunks(csv) : csv, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
