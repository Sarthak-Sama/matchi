import type { FeeKey, FeePrior, HomeKind } from "@tokyo/shared";

// Matchi's starting guesses, used in production too until a home type has enough
// rooms to fit its own. n = 0 says nothing was counted.
// Each row: chance the fee is not charged, the usual size when it is (yen, or
// months of rent), and the log spread of that size.
type Guess = readonly [pZero: number, size: { yen: number } | { months: number }, sigma: number];

const SHARE_HOUSE: Record<FeeKey, Guess> = {
  // Nearly every operator charges a monthly house fee.
  common: [0.05, { yen: 13_000 }, 0.3],
  // Usually inside the house fee, which operators charge flat; otherwise a flat monthly sum.
  utilities: [0.85, { yen: 11_000 }, 0.3],
  // A small fixed deposit is common; many advertise none.
  deposit: [0.3, { yen: 30_000 }, 0.35],
  // Share houses almost never ask key money.
  key_money: [0.97, { yen: 30_000 }, 0.4],
  // Operators let their own rooms, so there is usually no agent.
  agency: [0.97, { yen: 30_000 }, 0.4],
  // About half use a guarantee company.
  guarantor: [0.5, { months: 0.5 }, 0.3],
  // Often taken on leaving or at signing.
  cleaning: [0.4, { yen: 20_000 }, 0.3],
  // A sign-up fee is the usual one-off.
  contract: [0.2, { yen: 30_000 }, 0.35],
  // Few share houses charge for renewing.
  renewal: [0.7, { yen: 15_000 }, 0.3],
};

const APARTMENT: Record<FeeKey, Guess> = {
  // Most flats add a management fee.
  common: [0.1, { yen: 7_000 }, 0.45],
  // The landlord rarely bills them, but the person still pays the utility companies. Counting
  // them as free would make every flat look cheaper than a share house that includes them.
  utilities: [0.02, { yen: 10_000 }, 0.3],
  // Zero or one month.
  deposit: [0.4, { months: 1 }, 0.2],
  // Zero or one month, a little more often zero.
  key_money: [0.55, { months: 1 }, 0.2],
  // One month plus tax is the legal ceiling and the usual charge.
  agency: [0.15, { months: 1.1 }, 0.25],
  // Guarantee companies take about half a month to start.
  guarantor: [0.1, { months: 0.5 }, 0.35],
  // Cleaning is often written into the lease.
  cleaning: [0.4, { yen: 40_000 }, 0.35],
  // Small signing extras: lock change, support plans.
  contract: [0.3, { yen: 20_000 }, 0.45],
  // One month every two years is common in Tokyo.
  renewal: [0.3, { months: 1 }, 0.2],
};

// A rented house: no shared-building fee, otherwise like a flat.
const HOUSE: Record<FeeKey, Guess> = {
  ...APARTMENT,
  common: [0.75, { yen: 5_000 }, 0.4],
  cleaning: [0.3, { yen: 70_000 }, 0.35],
};

const BY_TYPE: Record<HomeKind, Record<FeeKey, Guess>> = {
  share_house: SHARE_HOUSE,
  apartment: APARTMENT,
  house: HOUSE,
};

export const FEE_PRIORS: readonly FeePrior[] = Object.entries(BY_TYPE).flatMap(([homeType, fees]) =>
  Object.entries(fees).map(([fee, [pZero, size, sigma]]) => ({
    homeType: homeType as HomeKind,
    fee: fee as FeeKey,
    pZero,
    medianYen: "yen" in size ? size.yen : null,
    medianRentMonths: "months" in size ? size.months : null,
    sigma,
    n: 0,
  })),
);

export function feePrior(homeType: HomeKind, fee: FeeKey): FeePrior {
  return FEE_PRIORS.find((prior) => prior.homeType === homeType && prior.fee === fee)!;
}
