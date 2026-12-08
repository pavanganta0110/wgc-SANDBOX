/** Splits a reply into paragraphs, lists and tables. Everything stays text, so nothing the model writes can run. */
export type AnswerBlock = { type: "text"; text: string } | { type: "list"; ordered: boolean; items: string[] } | { type: "table"; header: string[]; rows: string[][] };

const cells = (line: string) =>
  line
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());
const isRule = (line: string) => /^\|?[\s:|-]+\|?$/.test(line) && line.includes("-");
const ITEM = /^(?:([-*•])|(\d+)[.)])\s+(.*)$/;

export function answerBlocks(answer: string): AnswerBlock[] {
  const lines = answer.replace(/\*\*(.+?)\*\*/g, "$1").split("\n").map((l) => l.trim());
  const blocks: AnswerBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (line.startsWith("|") && isRule(lines[i + 1] ?? "")) {
      const header = cells(line);
      const rows: string[][] = [];
      for (i += 2; lines[i]?.startsWith("|"); i++) rows.push(header.map((_, c) => cells(lines[i])[c] ?? ""));
      i--;
      blocks.push({ type: "table", header, rows });
      continue;
    }
    const item = line.match(ITEM);
    const last = blocks.at(-1);
    if (item) {
      const ordered = Boolean(item[2]);
      if (last?.type === "list" && last.ordered === ordered) last.items.push(item[3]);
      else blocks.push({ type: "list", ordered, items: [item[3]] });
      continue;
    }
    blocks.push({ type: "text", text: line.replace(/^#+\s+/, "") });
  }
  return blocks;
}

/** Amounts and counts line up on the right. */
export const isNumeric = (value: string) => /^-?\$?\d[\d,]*(\.\d+)?%?$/.test(value);
