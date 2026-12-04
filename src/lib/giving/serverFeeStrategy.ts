import { calculateWgcFeeAmounts, FeeCalculationInput, FeeCalculationResult } from "./feeCalculator";
import { DEFAULT_RATES, hasOwnOrganizationPaidRates } from "./feeRates";

export type TransferFeeStrategyResult = FeeCalculationResult & {
  feeProfileId: string;
  // What the Finix transfer must carry as supplemental_fee (0 = none).
  transferSupplementalFeeCents: number;
};

/**
 * Server-only function that resolves the WGC fee strategy,
 * validates environment configuration, and selects the exact Finix Fee Profile ID.
 */
export function resolveWgcTransferFeeStrategy(input: FeeCalculationInput): TransferFeeStrategyResult {
  const result = calculateWgcFeeAmounts(input);

  const zeroProfileId = process.env.WGC_DONOR_COVERED_ZERO_FEE_PROFILE_ID;
  const orgPaidProfileId = process.env.WGC_ORGANIZATION_PAID_FEE_PROFILE_ID;

  if (!zeroProfileId) {
    throw new Error("Server configuration error: Missing WGC_DONOR_COVERED_ZERO_FEE_PROFILE_ID");
  }
  if (!orgPaidProfileId) {
    throw new Error("Server configuration error: Missing WGC_ORGANIZATION_PAID_FEE_PROFILE_ID");
  }

  // Double check that we are not mixing up live and sandbox IDs (sandbox start with FP, typically, but length check or so? 
  // Let's just fail if not set, we did check them manually.
  
  let feeProfileId: string;
  let transferSupplementalFeeCents = 0;
  if (result.feePaidBy === "DONOR") {
    feeProfileId = zeroProfileId;
    transferSupplementalFeeCents = result.supplementalFeeCents;
  } else if (hasOwnOrganizationPaidRates(input.rates ?? DEFAULT_RATES)) {
    // The shared profile only knows the standard rates, so charge nothing from it and send this one's fee.
    feeProfileId = zeroProfileId;
    transferSupplementalFeeCents = result.expectedFeeCents;
  } else {
    feeProfileId = orgPaidProfileId;
  }

  return {
    ...result,
    feeProfileId,
    transferSupplementalFeeCents,
  };
}
