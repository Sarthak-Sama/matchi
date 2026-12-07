import type { LayoutId, ModelParams, RentEstimateResult } from "@tokyo/shared";
import {
  estimateRent,
  LAYOUTS,
  localLandMultiplier,
  rentSizeFactor,
  rentStatBaseConfidence,
  wardMedianLandValues,
} from "@tokyo/shared";

import { loadModelParams } from "../../agent/feature-store.js";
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

interface RentStats {
  readonly rentPerSqmYen: number;
  readonly managementFeeYen: number;
  readonly landPricePointCount: number;
  readonly rentSource: string;
  readonly rentSourcePeriod: string;
}

function rentRequest(stats: RentStats, layout: LayoutId, currentYear: number) {
  return {
    layout,
    wardRentPerSqmYen: stats.rentPerSqmYen,
    managementFeeYen: stats.managementFeeYen,
    landPricePointCount: stats.landPricePointCount,
    source: stats.rentSource,
    sourcePeriod: stats.rentSourcePeriod,
    baseConfidence: rentStatBaseConfidence(stats.rentSource, stats.rentSourcePeriod, currentYear),
    currentYear,
  };
}

export function recomputeRentForLayout(
  inputs: StoredRentInputs,
  layout: LayoutId,
  currentYear: number,
): RentEstimateResult {
  return estimateRent({
    ...rentRequest(inputs, layout, currentYear),
    landPriceMultiplier: inputs.landPriceMultiplier,
    landPriceUsedFallback: inputs.landPriceUsedFallback,
  });
}

/**
 * The rent inputs of a locality, as the agent engine reads them: the IDW land
 * value, its distance to the nearest price point and the fallback flag, in
 * place of a stored multiplier. Same columns as agent.area_features.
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

export type RentModelParams = Pick<ModelParams, "rentElasticity" | "rentClamp">;

export interface RentModel {
  readonly params: RentModelParams;
  readonly wardMedianLandValues: ReadonlyMap<string, number>;
}

export async function loadRentModelParams(pool: DbPool): Promise<RentModelParams> {
  const { rentElasticity, rentClamp } = await loadModelParams(pool);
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

export function recomputeLocalityRent(
  inputs: LocalityRentInputs,
  wardCode: string,
  layout: LayoutId,
  currentYear: number,
  model: RentModel,
): RentEstimateResult {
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
    ...rentRequest(inputs, layout, currentYear),
    landPriceMultiplier,
    landPriceUsedFallback: inputs.landPriceUsedFallback === true,
    sizeFactor: rentSizeFactor(LAYOUTS[layout].midSqm),
  });
}
