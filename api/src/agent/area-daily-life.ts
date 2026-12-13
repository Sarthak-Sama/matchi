import { areaProfileOf } from "@tokyo/shared";
import type { AreaFeatures, AreaProfile } from "@tokyo/shared";

function definedFields(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

function dailyLifeField(dailyLife: AreaProfile["dailyLife"]): Record<string, unknown> {
  const counts = definedFields({
    daycare: dailyLife.daycare,
    school_primary: dailyLife.schoolPrimary,
    school_secondary: dailyLife.schoolSecondary,
    hospital: dailyLife.hospital,
    library: dailyLife.library,
    gym: dailyLife.gym,
  });
  if (Object.keys(counts).length === 0) return {};
  return {
    daily_life: {
      ...counts,
      within:
        "about a 13-minute walk along streets from typical points in the area (OSM places, median over sample points)",
    },
  };
}

function residentsField(residents: AreaProfile["residents"]): Record<string, unknown> {
  const census = definedFields({
    density_per_km2: residents.densityPerKm2,
    persons_per_household: residents.personsPerHousehold,
    share_under_15: residents.shareUnder15,
    share_20_to_39: residents.share20to39,
    share_65_plus: residents.share65Plus,
    share_foreign: residents.shareForeign,
  });
  return Object.keys(census).length > 0 ? { residents: census } : {};
}

function terrainField(terrain: AreaProfile["terrain"]): Record<string, unknown> {
  if (terrain.hilliness === undefined) return {};
  return {
    terrain: {
      hilliness: terrain.hilliness,
      typical_slope_pct: terrain.slopeMedianPct,
      steepest_tenth_slope_pct: terrain.slopeP90Pct,
      elevation_m: terrain.elevationM,
      note: "slope of the land (GSI 5 m elevation model), not of a particular street; typical_slope_pct 3 means 3 m of rise per 100 m",
    },
  };
}

function buildingAgeField(buildings: AreaProfile["buildings"]): Record<string, unknown> {
  if (buildings.medianYearBuilt === undefined) return {};
  return {
    building_age: {
      level: "ward",
      median_year_built: buildings.medianYearBuilt,
      share_built_before_1981: buildings.shareBefore1981,
      share_built_since_2001: buildings.shareSince2001,
      note: "figure for the whole ward (2023 housing survey), the same for every area in it; not known per area",
    },
  };
}

function landTrendField(landTrend: AreaProfile["landTrend"]): Record<string, unknown> {
  if (landTrend === undefined) return {};
  return {
    land_trend: {
      change_1y_pct: landTrend.change1yPct,
      change_5y_pct: landTrend.change5yPct,
      change_10y_pct: landTrend.change10yPct,
      survey_points: landTrend.pointCount,
      from: landTrend.fromNearbyPoints
        ? "nearest survey points outside the area"
        : "survey points inside the area",
      note: "median change of the official residential land price (MLIT 地価公示), not of rents or sale prices",
    },
  };
}

export function dailyLifeOf(area: AreaFeatures): Record<string, unknown> {
  const { dailyLife, residents, terrain, buildings, landTrend } = areaProfileOf(area);
  return {
    ...dailyLifeField(dailyLife),
    ...residentsField(residents),
    ...terrainField(terrain),
    ...buildingAgeField(buildings),
    ...landTrendField(landTrend),
  };
}
