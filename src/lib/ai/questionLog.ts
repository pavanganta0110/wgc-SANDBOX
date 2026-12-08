/**
 * What gets remembered about a question so WGC can see which help is missing.
 * The question and the answer are never stored: only which lookups were used,
 * and for an unanswered one, an area and a short general description.
 */
import type Anthropic from "@anthropic-ai/sdk";

export const AREAS = [
  "payments", "refunds", "recurring", "donors", "giving_links", "deposits", "reports", "events", "auctions", "pledges",
  "invoices", "campaigns", "text_to_give", "merchandise", "settings", "team", "billing", "integrations", "migration", "other",
] as const;
export type Area = (typeof AREAS)[number];

export interface Unanswered {
  area: Area;
  summary: string;
}

export const UNANSWERED_TOOL: Anthropic.Beta.BetaTool = {
  name: "note_unanswered",
  description: "Record that you could not answer a platform question, so the missing help can be written.",
  input_schema: {
    type: "object",
    properties: {
      area: { type: "string", enum: [...AREAS] },
      summary: {
        type: "string",
        description: "What was asked, in under ten general words, such as 'how to close event registration'. No names of people or organizations, no amounts, dates or contact details.",
      },
    },
    required: ["area", "summary"],
  },
};

/** The model is told to leave details out; this removes emails and numbers even if it does not. */
export function toUnanswered(input: unknown): Unanswered {
  const { area, summary } = (input ?? {}) as Record<string, unknown>;
  const text = typeof summary === "string" ? summary : "";
  return {
    area: AREAS.includes(area as Area) ? (area as Area) : "other",
    summary: text.replace(/\S+@\S+/g, "").replace(/[$]?\d[\d,.\/-]*/g, "").replace(/\s+/g, " ").trim().slice(0, 80),
  };
}
