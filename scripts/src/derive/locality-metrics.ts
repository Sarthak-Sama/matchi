import type { PoolClient } from "pg";

import {
  AMENITY_WEIGHTS,
  CATCHMENT_RADIUS_M,
  LIFESTYLE_SUFFICIENCY_TARGETS,
  QUIETNESS_WEIGHTS,
  ROAD_RAIL_BUFFER_M,
} from "@tokyo/shared";

import { lateNightConditionSql } from "./amenities.js";

// Only about 1 in 9 eateries carries opening hours, so the raw late-night count mostly measures
// tagging. The count is estimated instead: the late-night share among venues that have hours,
// times all venues. It is left null when too few venues carry hours to estimate a share.
const MIN_LATE_NIGHT_COVERAGE = 0.05;
const MIN_LATE_NIGHT_TAGGED_VENUES = 5;

// Declared once: the SQL refers to a value by name and the bound array follows the same order.
const PARAMS = {
  catchmentRadiusM: CATCHMENT_RADIUS_M,
  roadRailBufferM: ROAD_RAIL_BUFFER_M,
  supermarketWeight: AMENITY_WEIGHTS.supermarket,
  groceryWeight: AMENITY_WEIGHTS.grocery,
  convenienceWeight: AMENITY_WEIGHTS.convenience,
  residentialZoningWeight: QUIETNESS_WEIGHTS.residentialZoningShare,
  inverseRoadRailWeight: QUIETNESS_WEIGHTS.inverseRoadRailExposure,
  inverseNightlifeWeight: QUIETNESS_WEIGHTS.inverseNightlifeDensity,
  supermarketTarget: LIFESTYLE_SUFFICIENCY_TARGETS.supermarketEquivalent,
  restaurantsAndCafesTarget: LIFESTYLE_SUFFICIENCY_TARGETS.restaurantsAndCafes,
  convenienceTarget: LIFESTYLE_SUFFICIENCY_TARGETS.convenience,
  cuisineTypesTarget: LIFESTYLE_SUFFICIENCY_TARGETS.cuisineTypes,
  lateNightTarget: LIFESTYLE_SUFFICIENCY_TARGETS.lateNight,
  healthTarget: LIFESTYLE_SUFFICIENCY_TARGETS.health,
  greenSpaceShareTarget: LIFESTYLE_SUFFICIENCY_TARGETS.greenSpaceShare,
  nightlifeForQuietnessTarget: LIFESTYLE_SUFFICIENCY_TARGETS.nightlifeForQuietness,
  minLateNightCoverage: MIN_LATE_NIGHT_COVERAGE,
  minLateNightTaggedVenues: MIN_LATE_NIGHT_TAGGED_VENUES,
};

type ParamName = keyof typeof PARAMS;

const param = Object.fromEntries(
  Object.keys(PARAMS).map((name, index) => [name, `$${String(index + 1)}`]),
) as Record<ParamName, string>;

const LOCALITY_METRICS_SQL = `WITH sample_catchments AS MATERIALIZED (
        SELECT ls.locality_id, ls.sample_number, ls.point,
          ST_Buffer(ls.point::geography, ${param.catchmentRadiusM})::geometry AS geom,
          ST_Area(ST_Buffer(ls.point::geography, ${param.catchmentRadiusM})::geometry::geography) AS area_sqm
        FROM locality_samples ls
      ), catchment_pois AS MATERIALIZED (
        -- Walking-network catchment where one was computed, else the circle.
        SELECT w.locality_id, w.sample_number, p.category, p.cuisine, p.opening_hours
        FROM locality_sample_walk_pois w
        JOIN pois p ON p.id = w.poi_id
        UNION ALL
        SELECT sc.locality_id, sc.sample_number, p.category, p.cuisine, p.opening_hours
        FROM sample_catchments sc
        JOIN pois p ON ST_DWithin(p.point::geography, sc.point::geography, ${param.catchmentRadiusM})
        WHERE NOT EXISTS (
          SELECT 1 FROM locality_sample_walk lw
          WHERE lw.locality_id = sc.locality_id AND lw.sample_number = sc.sample_number)
      ), amenities AS MATERIALIZED (
        SELECT sc.locality_id, sc.sample_number,
          COALESCE(SUM((p.category = 'supermarket')::int), 0)::double precision AS supermarkets,
          COALESCE(SUM((p.category = 'grocery')::int), 0)::double precision AS groceries,
          COALESCE(SUM((p.category = 'convenience')::int), 0)::double precision AS convenience,
          COALESCE(SUM((p.category = 'restaurant')::int), 0)::double precision AS restaurants,
          COALESCE(SUM((p.category = 'cafe')::int), 0)::double precision AS cafes,
          COALESCE(SUM((p.category = 'bar')::int), 0)::double precision AS nightlife,
          COALESCE(SUM((p.category = 'health')::int), 0)::double precision AS health,
          COALESCE(SUM((p.category = 'daycare')::int), 0)::double precision AS daycare,
          COALESCE(SUM((p.category = 'school_primary')::int), 0)::double precision AS school_primary,
          COALESCE(SUM((p.category = 'school_secondary')::int), 0)::double precision AS school_secondary,
          COALESCE(SUM((p.category = 'hospital')::int), 0)::double precision AS hospital,
          COALESCE(SUM((p.category = 'library')::int), 0)::double precision AS library,
          COALESCE(SUM((p.category = 'gym')::int), 0)::double precision AS gym,
          COALESCE(SUM((p.category IN ('restaurant', 'cafe', 'bar')
            AND ${lateNightConditionSql("p.opening_hours")})::int), 0)::double precision AS late_night,
          COALESCE(SUM((p.category IN ('restaurant', 'bar'))::int), 0)::double precision AS eateries,
          COALESCE(SUM((p.category IN ('restaurant', 'bar')
            AND p.opening_hours IS NOT NULL)::int), 0)::double precision AS eateries_with_hours,
          COALESCE(SUM((p.category IN ('restaurant', 'cafe', 'bar'))::int), 0)::double precision AS venues,
          COALESCE(SUM((p.category IN ('restaurant', 'cafe', 'bar')
            AND p.opening_hours IS NOT NULL)::int), 0)::double precision AS venues_with_hours,
          COUNT(DISTINCT p.cuisine) FILTER (WHERE p.category IN ('restaurant', 'cafe'))::double precision AS cuisine
        FROM sample_catchments sc
        LEFT JOIN catchment_pois p
          ON p.locality_id = sc.locality_id AND p.sample_number = sc.sample_number
        GROUP BY sc.locality_id, sc.sample_number
      ), residential_union AS MATERIALIZED (
        SELECT ST_UnaryUnion(ST_Collect(ST_CollectionExtract(ST_MakeValid(geom), 3))) AS geom
        FROM zoning_areas WHERE is_residential
      ), road_rail_union AS MATERIALIZED (
        SELECT ST_UnaryUnion(ST_Collect(buffered.geom)) AS geom
        FROM (
          SELECT ST_Buffer(geom::geography, ${param.roadRailBufferM})::geometry AS geom FROM major_roads
          UNION ALL
          SELECT ST_Buffer(geom::geography, ${param.roadRailBufferM})::geometry AS geom FROM rail_lines WHERE geom IS NOT NULL
        ) buffered
      ), green_union AS MATERIALIZED (
        SELECT ST_UnaryUnion(ST_Collect(ST_CollectionExtract(ST_MakeValid(geom), 3))) AS geom
        FROM green_spaces
      ), area_metrics AS MATERIALIZED (
        SELECT sc.locality_id, sc.sample_number,
          CASE WHEN ru.geom IS NOT NULL AND ST_Intersects(sc.geom, ru.geom)
            THEN LEAST(1, GREATEST(0, ST_Area(ST_Intersection(sc.geom, ru.geom)::geography) / sc.area_sqm))
            ELSE 0 END AS residential_share,
          CASE WHEN rr.geom IS NOT NULL AND ST_Intersects(sc.geom, rr.geom)
            THEN LEAST(1, GREATEST(0, ST_Area(ST_Intersection(sc.geom, rr.geom)::geography) / sc.area_sqm))
            ELSE 0 END AS road_rail_share,
          CASE WHEN gu.geom IS NOT NULL AND ST_Intersects(sc.geom, gu.geom)
            THEN LEAST(1, GREATEST(0, ST_Area(ST_Intersection(sc.geom, gu.geom)::geography) / sc.area_sqm))
            ELSE 0 END AS green_share
        FROM sample_catchments sc
        CROSS JOIN residential_union ru CROSS JOIN road_rail_union rr CROSS JOIN green_union gu
      ), per_sample AS (
        SELECT a.locality_id, a.sample_number,
          a.supermarkets * ${param.supermarketWeight}::double precision + a.groceries * ${param.groceryWeight}::double precision
            + a.convenience * ${param.convenienceWeight}::double precision AS supermarket_equiv,
          a.restaurants, a.cafes, a.convenience, a.cuisine, a.health,
          CASE WHEN a.venues_with_hours >= ${param.minLateNightTaggedVenues}::double precision
            THEN a.late_night * a.venues / a.venues_with_hours END AS late_night,
          a.daycare, a.school_primary, a.school_secondary, a.hospital, a.library, a.gym, a.eateries,
          a.eateries_with_hours / NULLIF(a.eateries, 0) AS late_night_coverage,
          am.green_share, am.residential_share, am.road_rail_share, a.nightlife,
          100 * (
            ${param.residentialZoningWeight}::double precision * am.residential_share
            + ${param.inverseRoadRailWeight}::double precision * (1 - am.road_rail_share)
            + ${param.inverseNightlifeWeight}::double precision * (1 - LEAST(1,
              ln(1 + a.nightlife) / ln(1 + ${param.nightlifeForQuietnessTarget}::double precision)))
          ) AS quietness
        FROM amenities a
        JOIN area_metrics am USING (locality_id, sample_number)
      ), medians AS (
        SELECT locality_id,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY supermarket_equiv) AS supermarket_equiv,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY restaurants) AS restaurants,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY cafes) AS cafes,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY restaurants + cafes) AS restaurant_cafe_total,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY convenience) AS convenience,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY cuisine) AS cuisine,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY late_night) AS late_night,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY health) AS health,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY daycare) AS daycare,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY school_primary) AS school_primary,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY school_secondary) AS school_secondary,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY hospital) AS hospital,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY library) AS library,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY gym) AS gym,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY eateries) AS eateries,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY late_night_coverage) AS late_night_coverage,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY green_share) AS green_share,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY quietness) AS quietness,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY residential_share) AS residential_share,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY road_rail_share) AS road_rail_share,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY nightlife) AS nightlife
        FROM per_sample GROUP BY locality_id
      ), gated AS (
        SELECT m.*, COALESCE(
          m.late_night IS NOT NULL AND m.late_night_coverage >= ${param.minLateNightCoverage}::double precision,
          false) AS enough_hours
        FROM medians m
      ), methods AS (
        SELECT ls.locality_id,
          CASE count(lw.sample_number)
            WHEN count(*) THEN 'network'
            WHEN 0 THEN 'circle'
            ELSE 'mixed' END AS catchment_method
        FROM locality_samples ls
        LEFT JOIN locality_sample_walk lw
          ON lw.locality_id = ls.locality_id AND lw.sample_number = ls.sample_number
        GROUP BY ls.locality_id
      ), source_vintage AS (
        SELECT jsonb_strip_nulls(jsonb_build_object(
          'pois', (SELECT max(source_updated_at) FROM pois),
          'zoning_areas', (SELECT max(source_updated_at) FROM zoning_areas),
          'green_spaces', (SELECT max(source_updated_at) FROM green_spaces),
          'major_roads', (SELECT max(source_updated_at) FROM major_roads),
          'rail_lines', (SELECT max(source_updated_at) FROM rail_lines)
        )) AS dates
      )
      INSERT INTO locality_metrics (
        locality_id, supermarket_count, restaurant_count, cafe_count, convenience_count, cuisine_variety_count,
        late_night_count, health_count, green_space_share, norm_amenity_supermarket, norm_amenity_restaurant,
        norm_amenity_convenience, norm_amenity_cuisine_variety, norm_amenity_late_night, norm_amenity_health,
        norm_green_space, norm_quietness, residential_zoning_share, road_rail_exposure_share,
        bar_count, quietness_raw, daycare_count, school_primary_count, school_secondary_count,
        hospital_count, library_count, gym_count, late_night_coverage, catchment_method, source_dates, derived_at
      )
      SELECT locality_id, round(supermarket_equiv)::integer, round(restaurants)::integer, round(cafes)::integer, round(convenience)::integer,
        round(cuisine)::integer, CASE WHEN enough_hours THEN round(late_night)::integer END, round(health)::integer, green_share,
        LEAST(100, 100 * ln(1 + supermarket_equiv) / ln(1 + ${param.supermarketTarget}::double precision)),
        LEAST(100, 100 * ln(1 + restaurant_cafe_total) / ln(1 + ${param.restaurantsAndCafesTarget}::double precision)),
        LEAST(100, 100 * ln(1 + convenience) / ln(1 + ${param.convenienceTarget}::double precision)),
        LEAST(100, 100 * ln(1 + cuisine) / ln(1 + ${param.cuisineTypesTarget}::double precision)),
        CASE WHEN enough_hours THEN LEAST(100, 100 * ln(1 + late_night) / ln(1 + ${param.lateNightTarget}::double precision)) END,
        LEAST(100, 100 * ln(1 + health) / ln(1 + ${param.healthTarget}::double precision)),
        LEAST(100, 100 * ln(1 + green_share) / ln(1 + ${param.greenSpaceShareTarget}::double precision)),
        quietness, residential_share, road_rail_share, round(nightlife)::integer, quietness / 100,
        round(daycare)::integer, round(school_primary)::integer, round(school_secondary)::integer,
        round(hospital)::integer, round(library)::integer, round(gym)::integer,
        late_night_coverage, me.catchment_method, sv.dates, now()
      FROM gated JOIN methods me USING (locality_id) CROSS JOIN source_vintage sv
      ON CONFLICT (locality_id) DO UPDATE SET
        supermarket_count = EXCLUDED.supermarket_count, restaurant_count = EXCLUDED.restaurant_count,
        cafe_count = EXCLUDED.cafe_count, convenience_count = EXCLUDED.convenience_count,
        cuisine_variety_count = EXCLUDED.cuisine_variety_count, late_night_count = EXCLUDED.late_night_count,
        health_count = EXCLUDED.health_count, green_space_share = EXCLUDED.green_space_share,
        norm_amenity_supermarket = EXCLUDED.norm_amenity_supermarket,
        norm_amenity_restaurant = EXCLUDED.norm_amenity_restaurant,
        norm_amenity_convenience = EXCLUDED.norm_amenity_convenience,
        norm_amenity_cuisine_variety = EXCLUDED.norm_amenity_cuisine_variety,
        norm_amenity_late_night = EXCLUDED.norm_amenity_late_night,
        norm_amenity_health = EXCLUDED.norm_amenity_health, norm_green_space = EXCLUDED.norm_green_space,
        norm_quietness = EXCLUDED.norm_quietness,
        residential_zoning_share = EXCLUDED.residential_zoning_share,
        road_rail_exposure_share = EXCLUDED.road_rail_exposure_share,
        bar_count = EXCLUDED.bar_count,
        quietness_raw = EXCLUDED.quietness_raw,
        daycare_count = EXCLUDED.daycare_count,
        school_primary_count = EXCLUDED.school_primary_count,
        school_secondary_count = EXCLUDED.school_secondary_count,
        hospital_count = EXCLUDED.hospital_count,
        library_count = EXCLUDED.library_count,
        gym_count = EXCLUDED.gym_count,
        late_night_coverage = EXCLUDED.late_night_coverage,
        catchment_method = EXCLUDED.catchment_method,
        source_dates = EXCLUDED.source_dates,
        derived_at = EXCLUDED.derived_at`;

export async function computeLocalityMetrics(client: PoolClient): Promise<number> {
  const { rowCount } = await client.query(LOCALITY_METRICS_SQL, Object.values(PARAMS));
  return rowCount ?? 0;
}
