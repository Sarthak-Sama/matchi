import type {
  Confidence,
  LayoutId,
  ModelParams,
  RentEstimateResult,
} from "@tokyo/shared";
import {
  estimateRent,
  LAYOUTS,
  localLandMultiplier,
  rentSizeFactor,
  rentStatBaseConfidence,
  wardMedianLandValues,
} from "@tokyo/shared";

import { toModelParams } from "../../agent/feature-store.js";
import type { DbPool } from "../../db.js";

export interface StoredRentInputs {
  readonly rentPerSqmYen: number;
  readonly managementFeeYen: number;
  readonly landPriceMultiplier: number;
  readonly landPricePointCount: number;

  readonly landPriceUsedFallback: boolean;
  readonly rentSource: string;
  readonly rentSourcePeriod: string;
}

export type StoredRentInputRow = {
  readonly [Key in keyof StoredRentInputs]: StoredRentInputs[Key] | null;
};

export function readStoredRentInputs(row: StoredRentInputRow): StoredRentInputs | null {
  if (
    row.rentPerSqmYen === null ||
    row.managementFeeYen === null ||
    row.landPriceMultiplier === null ||
    row.landPricePointCount === null ||
    row.landPriceUsedFallback === null ||
    row.rentSource === null ||
    row.rentSourcePeriod === null
  ) {
    return null;
  }

  return {
    rentPerSqmYen: row.rentPerSqmYen,
    managementFeeYen: row.managementFeeYen,
    landPriceMultiplier: row.landPriceMultiplier,
    landPricePointCount: row.landPricePointCount,
    landPriceUsedFallback: row.landPriceUsedFallback,
    rentSource: row.rentSource,
    rentSourcePeriod: row.rentSourcePeriod,
  };
}

export function recomputeRentForLayout(
  inputs: StoredRentInputs,
  layout: LayoutId,
  currentYear: number,
): RentEstimateResult {
  const baseConfidence: Confidence = rentStatBaseConfidence(
    inputs.rentSource,
    inputs.rentSourcePeriod,
    currentYear,
  );

  return estimateRent({
    layout,
    wardRentPerSqmYen: inputs.rentPerSqmYen,
    managementFeeYen: inputs.managementFeeYen,
    landPriceMultiplier: inputs.landPriceMultiplier,
    landPricePointCount: inputs.landPricePointCount,
    landPriceUsedFallback: inputs.landPriceUsedFallback,
    source: inputs.rentSource,
    sourcePeriod: inputs.rentSourcePeriod,
    baseConfidence,
    currentYear,
  });
}

/**
 * The rent inputs of a locality, as the agent engine reads them: the IDW land
 * value, its distance to the nearest price point and the fallback flag, in
 * place of a stored multiplier (R18). Same columns as agent.area_features.
 */
export interface LocalityRentInputs {
  readonly rentPerSqmYen: number;
  readonly managementFeeYen: number;
  readonly landValueYenPerSqm: number | null;
  readonly landValueNearestM: number | null;
  readonly landPricePointCount: number;
  readonly landPriceUsedFallback: boolean | null;
  readonly rentSource: string;
  readonly rentSourcePeriod: string;
}

export type LocalityRentInputRow = {
  readonly [Key in keyof LocalityRentInputs]: LocalityRentInputs[Key] | null;
};

/** Null when the ward has no rent stats. A missing land value or fallback flag is allowed (multiplier 1). */
export function readLocalityRentInputs(row: LocalityRentInputRow): LocalityRentInputs | null {
  if (
    row.rentPerSqmYen === null ||
    row.managementFeeYen === null ||
    row.landPricePointCount === null ||
    row.rentSource === null ||
    row.rentSourcePeriod === null
  ) {
    return null;
  }
  return {
    rentPerSqmYen: row.rentPerSqmYen,
    managementFeeYen: row.managementFeeYen,
    landValueYenPerSqm: row.landValueYenPerSqm,
    landValueNearestM: row.landValueNearestM,
    landPricePointCount: row.landPricePointCount,
    landPriceUsedFallback: row.landPriceUsedFallback,
    rentSource: row.rentSource,
    rentSourcePeriod: row.rentSourcePeriod,
  };
}

/** What /find needs of the engine's calibration: elasticity and clamp (agent.model_params). The size factor is a code constant (LAYOUT_RENT_FACTOR). */
export type RentModelParams = Pick<ModelParams, "rentElasticity" | "rentClamp">;

export interface RentModel {
  readonly params: RentModelParams;
  /** ward_code -> median IDW land value over the ward's localities, as the engine computes it. */
  readonly wardMedianLandValues: ReadonlyMap<string, number>;
}

const MODEL_PARAMS_SQL = `SELECT key, value FROM agent.model_params`;

/** Elasticity and clamp the engine uses, read from the same table. */
export async function loadRentModelParams(pool: DbPool): Promise<RentModelParams> {
  const paramResult = (await pool.query(MODEL_PARAMS_SQL)) as {
    rows: { key: string; value: number }[];
  };
  const { rentElasticity, rentClamp } = toModelParams(paramResult.rows);
  return { rentElasticity, rentClamp };
}

export function buildRentModel(
  params: RentModelParams,
  localities: readonly {
    readonly wardCode: string | null;
    readonly landValueYenPerSqm: number | null;
  }[],
): RentModel {
  const medians = wardMedianLandValues(
    localities.flatMap((row) =>
      row.wardCode === null
        ? []
        : [{ ward_code: row.wardCode, land_value_yen_per_sqm: row.landValueYenPerSqm }],
    ),
  );
  return { params, wardMedianLandValues: medians };
}

/**
 * /find's rent for a locality and layout: the engine's land multiplier, size
 * factor and formula (shared helpers), so both give the same median yen.
 */
export function recomputeLocalityRent(
  inputs: LocalityRentInputs,
  wardCode: string,
  layout: LayoutId,
  currentYear: number,
  model: RentModel,
): RentEstimateResult {
  const baseConfidence: Confidence = rentStatBaseConfidence(
    inputs.rentSource,
    inputs.rentSourcePeriod,
    currentYear,
  );
  const landPriceMultiplier = localLandMultiplier(
    {
      landValueYenPerSqm: inputs.landValueYenPerSqm,
      wardMedianLandValue: model.wardMedianLandValues.get(wardCode) ?? null,
      landValueNearestM: inputs.landValueNearestM,
      usedFallback: inputs.landPriceUsedFallback,
    },
    model.params,
  );

  return estimateRent({
    layout,
    wardRentPerSqmYen: inputs.rentPerSqmYen,
    managementFeeYen: inputs.managementFeeYen,
    landPriceMultiplier,
    landPricePointCount: inputs.landPricePointCount,
    landPriceUsedFallback: inputs.landPriceUsedFallback === true,
    source: inputs.rentSource,
    sourcePeriod: inputs.rentSourcePeriod,
    baseConfidence,
    currentYear,
    sizeFactor: rentSizeFactor(LAYOUTS[layout].midSqm),
  });
}
