const escapeHtml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type Vars = { firstName: string; organizationName: string };

export function firstNameOf(name: string | null | undefined): string {
  return name?.trim().split(/\s+/)[0] || "there";
}

/** {{firstName}} / {{organizationName}} filled in, as plain text. Unknown {{...}} are left as they are. */
export function fillVars(text: string, vars: Vars): string {
  return text.replace(/\{\{\s*(firstName|organizationName)\s*\}\}/g, (_, key: keyof Vars) => vars[key]);
}

/**
 * Plain text to email HTML: everything is escaped (an admin cannot inject markup), a blank line starts a new
 * paragraph, lines starting with "- " become a list, and bare https:// links become links.
 */
export function textToHtml(text: string, vars: Vars): string {
  const link = (s: string) => s.replace(/(https:\/\/[^\s<]+)/g, (u) => `<a href="${u}" style="color:#0B5DBC;">${u}</a>`);
  return fillVars(text, vars)
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split("\n");
      if (lines.every((l) => l.startsWith("- "))) {
        return `<ul style="margin:0 0 16px 0;padding-left:20px;">${lines.map((l) => `<li style="margin:0 0 6px 0;">${link(escapeHtml(l.slice(2)))}</li>`).join("")}</ul>`;
      }
      return `<p style="margin:0 0 16px 0;">${link(escapeHtml(lines.join("\n"))).replace(/\n/g, "<br/>")}</p>`;
    })
    .join("");
}

export function unsubscribeFooter(url: string): string {
  return `<p style="margin:28px 0 0 0;padding-top:14px;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.5;color:#94a3b8;">You're receiving this because you're the owner of an organization on WGC Payments. If you'd rather not get product emails from us, you can <a href="${escapeHtml(url)}" style="color:#94a3b8;text-decoration:underline;">unsubscribe</a>.</p>`;
}
