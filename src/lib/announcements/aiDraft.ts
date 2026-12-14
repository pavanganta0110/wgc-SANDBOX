import Anthropic from "@anthropic-ai/sdk";
import { isAiChatEnabled } from "@/lib/ai/chat";
import { AnnouncementError } from "@/lib/announcements/send";

export const MAX_BRIEF = 3000;
const MODEL = "claude-sonnet-5-5";

const SYSTEM = `You write short product emails from WGC Payments to the owners of organizations (churches, nonprofits, schools) that use WGC to take donations.

Rules:
- Use ONLY facts the admin gives you. Never invent features, prices, fees, dates, numbers, links or promises. If something needed is missing, leave it out rather than guess.
- Plain, warm, direct words. Short paragraphs. No hype, no emoji, no exclamation marks.
- Plain text only: a blank line starts a new paragraph; lines starting with "- " make a list; write links as full https:// URLs. No markdown, no HTML.
- Start with "Hi {{firstName}}," and you may use {{organizationName}} where it reads naturally. Do not add an unsubscribe line or a signature block; both are added automatically. End with a short sign-off line such as "The WGC Payments team".
- Subject: under 70 characters, specific, no clickbait.
- If an existing draft is supplied, revise it as the admin asks and keep what they did not ask to change.`;

export type Draft = { subject: string; bodyText: string };

/** Turns the admin's notes (and optionally their current draft) into a subject and message. The admin reviews it before anything is sent. */
export async function draftAnnouncement(brief: string, current?: Draft): Promise<Draft> {
  if (!isAiChatEnabled()) throw new AnnouncementError("AI drafting is switched off here.", 503);
  const text = brief.trim();
  if (!text) throw new AnnouncementError("Tell the AI what the email is about first.");
  if (text.length > MAX_BRIEF) throw new AnnouncementError(`Keep the notes under ${MAX_BRIEF} characters.`);

  const client = new Anthropic({ timeout: 40_000, maxRetries: 1 });
  const hasCurrent = current && (current.bodyText.trim() || current.subject.trim());
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 1500,
    system: SYSTEM,
    tools: [
      {
        name: "write_email",
        description: "Return the finished email.",
        input_schema: { type: "object", properties: { subject: { type: "string" }, bodyText: { type: "string" } }, required: ["subject", "bodyText"] },
      },
    ],
    tool_choice: { type: "tool", name: "write_email" },
    messages: [
      {
        role: "user",
        content: hasCurrent
          ? `Current draft:\nSubject: ${current.subject}\n\n${current.bodyText}\n\nWhat to change / notes:\n${text}`
          : `Write the email. Notes:\n${text}`,
      },
    ],
  });
  const block = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
  const input = block?.input as { subject?: unknown; bodyText?: unknown } | undefined;
  if (!input || typeof input.subject !== "string" || typeof input.bodyText !== "string" || !input.bodyText.trim()) {
    throw new AnnouncementError("The AI could not write that. Try again with more detail.", 502);
  }
  return { subject: input.subject.trim().slice(0, 150), bodyText: input.bodyText.trim().slice(0, 8000) };
}
