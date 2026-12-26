import type { FeeKey, Fees } from "../contracts/fees.js";

export interface FeeSummary {
  monthlyKnownYen: number;
  sunkKnownYen: number;
  cashKnownYen: number;
  renewalYen: number;
  unknown: FeeKey[];
}

export function feeSummary(fees: Fees): FeeSummary {
  void fees;
  return { monthlyKnownYen: 0, sunkKnownYen: 0, cashKnownYen: 0, renewalYen: 0, unknown: [] };
}
