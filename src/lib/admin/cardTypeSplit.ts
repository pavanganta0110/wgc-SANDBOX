import type { CardTypeKey, VolumeSlice } from "@/lib/admin/platformMetrics";

export interface CardTypeSplitRow extends VolumeSlice {
  key: CardTypeKey;
  label: string;
  /** Whole-percent share of card volume. */
  percent: number;
}

const ORDER: [CardTypeKey, string][] = [
  ["DEBIT", "Debit"],
  ["CREDIT", "Credit"],
  ["PREPAID", "Prepaid"],
  ["UNKNOWN", "Unknown type"],
];

/**
 * The Card tile's debit/credit lines. Debit and credit always show; prepaid
 * and unknown show whenever they hold a payment, so the lines add up to the
 * Card total.
 */
export function cardTypeSplit(byCardType: Record<CardTypeKey, VolumeSlice>): CardTypeSplitRow[] {
  const total = ORDER.reduce((sum, [key]) => sum + byCardType[key].amountCents, 0);
  return ORDER.filter(([key]) => key === "DEBIT" || key === "CREDIT" || byCardType[key].count > 0).map(([key, label]) => ({
    key,
    label,
    amountCents: byCardType[key].amountCents,
    count: byCardType[key].count,
    percent: total > 0 ? Math.round((byCardType[key].amountCents / total) * 100) : 0,
  }));
}
