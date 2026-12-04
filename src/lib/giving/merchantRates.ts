import { prisma } from "@/lib/prisma";
import { DEFAULT_RATES, FeeRates, parseFeeRates } from "./feeRates";

/** The organization's rates in force at `at`. Server only. */
export async function getFeeRates(churchId: string, at: Date = new Date()): Promise<FeeRates> {
  const row = await prisma.merchantPricing.findFirst({
    where: { churchId, cancelledAt: null, effectiveAt: { lte: at } },
    orderBy: [{ effectiveAt: "desc" }, { createdAt: "desc" }],
    select: { ratesJson: true },
  });
  if (!row) return DEFAULT_RATES;
  // A row that cannot be read must stop the charge, never quietly price it differently.
  const parsed = parseFeeRates(row.ratesJson);
  if ("error" in parsed) throw new Error(`Stored pricing for ${churchId} is invalid: ${parsed.error}`);
  return parsed.rates;
}
