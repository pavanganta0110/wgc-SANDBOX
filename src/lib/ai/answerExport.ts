/** A reply as text to paste elsewhere, or its tables as a spreadsheet file. */
import { buildCsvExport, sanitizeCsvFormulaValue } from "@/lib/csvExport";
import { answerBlocks, isNumeric, type AnswerBlock } from "./answerBlocks";

type Table = Extract<AnswerBlock, { type: "table" }>;

// Donor names are typed by the public, so a cell must never run as a formula when pasted into a spreadsheet.
const cell = (value: string) => (isNumeric(value) ? value : sanitizeCsvFormulaValue(value));

export function answerPlainText(answer: string): string {
  return answerBlocks(answer)
    .map((b) => {
      if (b.type === "text") return b.text;
      if (b.type === "list") return b.items.map((item, i) => `${b.ordered ? `${i + 1}.` : "-"} ${item}`).join("\n");
      return [b.header, ...b.rows].map((row) => row.map(cell).join("\t")).join("\n");
    })
    .join("\n\n");
}

/** Every table in the reply as CSV, or null when it has none. */
export function answerCsv(answer: string): string | null {
  const tables = answerBlocks(answer).filter((b): b is Table => b.type === "table");
  if (!tables.length) return null;
  return tables
    .map((t) =>
      buildCsvExport(
        t.rows,
        t.header.map((header, c) => {
          const numeric = t.rows.every((r) => r[c] === "" || isNumeric(r[c]));
          // Written as plain numbers, so the spreadsheet can add them up.
          return { header, numeric, value: (row: string[]) => (numeric ? row[c].replace(/[$,]/g, "") : row[c]) };
        }),
      ),
    )
    .join("\n\n");
}
