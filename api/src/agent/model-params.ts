import { LAYOUTS } from "@tokyo/shared";
import type { CommuteErrorBand, ModelParams } from "@tokyo/shared";

export interface RentBand {
  band_low_yen: number | null;
  band_high_yen: number | null;
  dwellings: number;
}

export interface WardRentBand extends RentBand {
  ward_code: string;
}

export interface CommuteErrorRow {
  confidence: string;
  n: number;
  mean_error_minutes: number;
  mae_minutes: number;
  p90_abs_error_minutes: number;
}

/** Tables the engine reads beyond model_params. All may be empty, and the engine then falls back to its constants. */
export type CalibrationTables = Pick<ModelParams, "commuteError" | "rentSpreadByWard">;

/**
 * Quantile of the rent distribution held in survey bands, interpolating inside
 * the band that holds it. The 0-yen and not-stated bands are skipped, and a
 * quantile in the open top band returns that band's lower bound.
 */
function bandQuantile(bands: readonly RentBand[], q: number): number | null {
  const priced = bands
    .filter((b) => b.band_low_yen !== null && b.band_low_yen > 0)
    .sort((a, b) => a.band_low_yen! - b.band_low_yen!);
  const total = priced.reduce((sum, b) => sum + b.dwellings, 0);
  if (total <= 0) return null;
  let below = 0;
  for (const band of priced) {
    if (band.dwellings > 0 && below + band.dwellings >= q * total) {
      const low = band.band_low_yen!;
      if (band.band_high_yen === null) return low;
      return low + ((q * total - below) / band.dwellings) * (band.band_high_yen - low);
    }
    below += band.dwellings;
  }
  return null;
}

/** Per ward: 75th / 25th percentile rent. Wards whose bands give no usable ratio are left out. */
export function rentSpreadByWard(rows: readonly WardRentBand[]): Record<string, number> {
  const byWard = new Map<string, RentBand[]>();
  for (const row of rows) byWard.set(row.ward_code, [...(byWard.get(row.ward_code) ?? []), row]);
  const spread: Record<string, number> = {};
  for (const [ward, bands] of byWard) {
    const q25 = bandQuantile(bands, 0.25);
    const q75 = bandQuantile(bands, 0.75);
    if (q25 !== null && q75 !== null && q25 > 0) spread[ward] = q75 / q25;
  }
  return spread;
}

export function commuteErrorByConfidence(
  rows: readonly CommuteErrorRow[],
): NonNullable<ModelParams["commuteError"]> {
  const byConfidence: Partial<Record<"high" | "medium" | "low", CommuteErrorBand>> = {};
  for (const row of rows) {
    if (row.confidence !== "high" && row.confidence !== "medium" && row.confidence !== "low")
      continue;
    byConfidence[row.confidence] = {
      n: Number(row.n),
      meanErrorMinutes: Number(row.mean_error_minutes),
      maeMinutes: Number(row.mae_minutes),
      p90AbsErrorMinutes: Number(row.p90_abs_error_minutes),
    };
  }
  return byConfidence;
}

const isFiniteNumber = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value);

/**
 * The elasticity comes from the `rent_land_elasticity` row, the layout areas from LAYOUTS, and the clamp and
 * the evidence shares from their rows when present. The other model_params rows are not read by the engine.
 */
export function toModelParams(
  rows: readonly { key: string; value: number }[],
  tables: CalibrationTables = {},
): ModelParams {
  const byKey = new Map(rows.map((row) => [row.key, Number(row.value)]));
  const elasticity = byKey.get("rent_land_elasticity");
  if (!isFiniteNumber(elasticity)) {
    throw new Error("loadFeatureStore: agent.model_params has no usable rent_land_elasticity row");
  }
  const layoutAreaSqm: Record<string, number> = {};
  for (const [id, layout] of Object.entries(LAYOUTS)) layoutAreaSqm[id] = layout.midSqm;
  const params: ModelParams = { rentElasticity: elasticity, layoutAreaSqm };
  const clampMin = byKey.get("rent_local_multiplier_min");
  const clampMax = byKey.get("rent_local_multiplier_max");
  if (isFiniteNumber(clampMin) && isFiniteNumber(clampMax)) params.rentClamp = [clampMin, clampMax];
  const betaShare = byKey.get("evidence_beta_share");
  if (isFiniteNumber(betaShare)) params.betaShare = betaShare;
  const tauShare = byKey.get("evidence_tau_share");
  if (isFiniteNumber(tauShare)) params.tauShare = tauShare;
  return { ...params, ...tables };
}
