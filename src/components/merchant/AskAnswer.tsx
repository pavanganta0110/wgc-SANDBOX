import { answerBlocks, isNumeric } from "@/lib/ai/answerBlocks";

/** A reply laid out as text, lists and tables. */
export default function AskAnswer({ text }: { text: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-3 text-sm leading-relaxed text-slate-800">
      {answerBlocks(text).map((block, i) => {
        if (block.type === "text") return <p key={i}>{block.text}</p>;
        if (block.type === "list") {
          const List = block.ordered ? "ol" : "ul";
          return (
            <List key={i} className={`space-y-1 pl-5 marker:text-slate-400 ${block.ordered ? "list-decimal" : "list-disc"}`}>
              {block.items.map((item, j) => (
                <li key={j}>{item}</li>
              ))}
            </List>
          );
        }
        const right = block.header.map((_, c) => block.rows.length > 0 && block.rows.every((row) => row[c] === "" || isNumeric(row[c])));
        const align = (c: number) => (right[c] ? "text-right tabular-nums" : "text-left");
        return (
          <div key={i} className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50">
                  {block.header.map((h, c) => (
                    <th key={c} className={`whitespace-nowrap px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 ${align(c)}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {block.rows.map((row, r) => (
                  <tr key={r} className="hover:bg-slate-50">
                    {row.map((cell, c) => (
                      <td key={c} className={`px-3 py-2.5 ${align(c)} ${right[c] ? "whitespace-nowrap" : ""} ${c === 0 ? "font-medium text-slate-900" : "text-slate-700"}`}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
