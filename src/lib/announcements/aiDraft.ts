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
- If an existing draft is supplied, revise it as the admin asks and keep what they did not ask to change.
- Reply in exactly this shape and nothing else: the first line is "SUBJECT: " followed by the subject, then a blank line, then the message.`;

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
    messages: [
      {
        role: "user",
        content: hasCurrent
          ? `Current draft:\nSubject: ${current.subject}\n\n${current.bodyText}\n\nWhat to change / notes:\n${text}`
          : `Write the email. Notes:\n${text}`,
      },
    ],
  });
  const reply = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n");
  const parsed = parseDraft(reply);
  if (!parsed) throw new AnnouncementError("The AI could not write that. Try again with more detail.", 502);
  return parsed;
}

/** The reply is "SUBJECT: ..." on the first line, then the message. Anything else is not used. */
export function parseDraft(reply: string): Draft | null {
  const match = reply.trim().match(/^SUBJECT:[ \t]*(.+)\r?\n+([\s\S]+)$/i);
  if (!match) return null;
  const subject = match[1].trim().slice(0, 150);
  const bodyText = match[2].trim().slice(0, 8000);
  return subject && bodyText ? { subject, bodyText } : null;
}
