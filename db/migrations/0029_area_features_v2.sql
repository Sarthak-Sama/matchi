-- Appends the daily-life counts (0027), the census shares (0028) and, below, the
-- per-feature provenance table (plan D11, D12, D16). Columns are only appended:
-- the view keeps every column and position from 0022. population_density_per_km2,
-- persons_per_household and fire_rank were already exposed there; the feature
-- store now reads them.

CREATE OR REPLACE VIEW :"agent_schema".area_features AS
SELECT
  l.locality_id, l.name_en, l.name_ja, l.ward_code,
  w.name_en AS ward_name_en, w.name_ja AS ward_name_ja,
  ST_Y(l.centroid) AS lat, ST_X(l.centroid) AS lon,
  lm.rent_per_sqm_yen, lm.management_fee_yen, lm.land_price_multiplier,
  lm.land_price_used_fallback, lm.rent_source, lm.rent_source_period,
  lm.supermarket_count, lm.restaurant_count, lm.cafe_count, lm.convenience_count,
  lm.cuisine_variety_count, lm.late_night_count, lm.health_count, lm.green_space_share,
  lm.land_value_yen_per_sqm, lm.land_value_nearest_m,
  lm.rent_local_multiplier, lm.rent_per_sqm_local_yen,
  lm.residential_zoning_share, lm.road_rail_exposure_share, lm.bar_count, lm.quietness_raw,
  la.centrality_minutes,
  (la.hub_minutes ->> 'shinjuku')::double precision AS min_to_shinjuku,
  (la.hub_minutes ->> 'shibuya')::double precision AS min_to_shibuya,
  (la.hub_minutes ->> 'ikebukuro')::double precision AS min_to_ikebukuro,
  (la.hub_minutes ->> 'tokyo')::double precision AS min_to_tokyo,
  (la.hub_minutes ->> 'shinagawa')::double precision AS min_to_shinagawa,
  (la.hub_minutes ->> 'ueno')::double precision AS min_to_ueno,
  (la.hub_minutes ->> 'otemachi')::double precision AS min_to_otemachi,
  (la.hub_minutes ->> 'roppongi')::double precision AS min_to_roppongi,
  la.line_count, la.direct_reach_stations, la.stations_within_30_min,
  la.nearest_station_walk_min, la.confidence AS access_confidence,
  lm.reach_restaurant, lm.reach_cuisine_variety, lm.reach_late_night, lm.reach_green,
  l.population, l.households, l.area_sqm,
  lm.population_density_per_km2, lm.persons_per_household,
  -- 0022
  ls.quake_rank, ls.fire_rank, ls.flood_share, ls.crime_per_1k,
  1 - (
    SELECT avg(part)
    FROM unnest(ARRAY[ls.quake_rank / 5.0, ls.flood_share, cp.crime_percentile]::double precision[]) AS part
  ) AS safety_score,
  ns.name_ja AS nearest_station_name_ja,
  ns.name_en AS nearest_station_name_en,
  rs.market_refs AS rent_market_refs,
  -- 0029
  lm.daycare_count, lm.school_primary_count, lm.school_secondary_count,
  lm.hospital_count, lm.library_count, lm.gym_count, lm.late_night_coverage,
  lc.share_age_0_14, lc.share_age_20_39, lc.share_age_65_plus, lc.share_foreign
FROM localities l
JOIN locality_metrics lm USING (locality_id)
JOIN wards w ON w.ward_code = l.ward_code
LEFT JOIN locality_access la ON la.locality_id = l.locality_id
LEFT JOIN locality_safety ls ON ls.locality_id = l.locality_id
LEFT JOIN locality_census lc ON lc.locality_id = l.locality_id
LEFT JOIN (
  SELECT locality_id, percent_rank() OVER (ORDER BY crime_per_1k) AS crime_percentile
  FROM locality_safety
  WHERE crime_per_1k IS NOT NULL
) cp ON cp.locality_id = l.locality_id
LEFT JOIN LATERAL (
  SELECT sg.name_ja, sg.name_en
  FROM locality_sample_stations lss
  JOIN station_groups sg USING (station_group_id)
  WHERE lss.locality_id = l.locality_id
  ORDER BY lss.walk_distance_m, sg.station_group_id
  LIMIT 1
) ns ON true
LEFT JOIN rent_stats rs
  ON rs.ward_code = l.ward_code AND rs.source = lm.rent_source AND rs.period = lm.rent_source_period;

COMMENT ON COLUMN :"agent_schema".area_features.daycare_count IS 'OSM kindergartens and childcare centres (amenity=kindergarten or childcare) within the locality catchment. OSM coverage is uneven; treat as a lower bound. Null when the OSM import predates the column.';
COMMENT ON COLUMN :"agent_schema".area_features.school_primary_count IS 'OSM primary schools (amenity=school with isced:level 1 or a 小学校 name) in the catchment. Null when not yet derived.';
COMMENT ON COLUMN :"agent_schema".area_features.school_secondary_count IS 'OSM junior and senior high schools (amenity=school, 中学校 or 高等学校) in the catchment. Null when not yet derived.';
COMMENT ON COLUMN :"agent_schema".area_features.hospital_count IS 'OSM hospitals (amenity=hospital) in the catchment, split out of health_count. Null when not yet derived.';
COMMENT ON COLUMN :"agent_schema".area_features.library_count IS 'OSM libraries in the catchment. Null when not yet derived.';
COMMENT ON COLUMN :"agent_schema".area_features.gym_count IS 'OSM gyms and sports centres (leisure=fitness_centre or sports_centre) in the catchment. Null when not yet derived.';
COMMENT ON COLUMN :"agent_schema".area_features.late_night_coverage IS 'Share (0 to 1) of catchment restaurants and bars that carry opening_hours in OSM. Low coverage means late_night_count is unreliable.';
COMMENT ON COLUMN :"agent_schema".area_features.share_age_0_14 IS 'Share (0 to 1) of residents aged 0 to 14, 2020 census small-area tables. Null when pnpm import:census has not matched the locality.';
COMMENT ON COLUMN :"agent_schema".area_features.share_age_20_39 IS 'Share (0 to 1) of residents aged 20 to 39, 2020 census small-area tables. Null when not matched.';
COMMENT ON COLUMN :"agent_schema".area_features.share_age_65_plus IS 'Share (0 to 1) of residents aged 65 and over, 2020 census small-area tables. Null when not matched.';
COMMENT ON COLUMN :"agent_schema".area_features.share_foreign IS 'Share (0 to 1) of residents with foreign nationality, 2020 census small-area tables. Null when not matched.';

-- ---------------------------------------------------------------------------
-- agent.feature_sources: where each feature comes from and how far to trust it.
-- ---------------------------------------------------------------------------
CREATE TABLE :"agent_schema".feature_sources (
  feature text PRIMARY KEY,
  source text NOT NULL,
  vintage text,
  confidence text NOT NULL CHECK (confidence IN ('high', 'medium', 'low'))
);

COMMENT ON TABLE :"agent_schema".feature_sources IS
  'One row per engine feature (FEATURE_KEYS) plus rent, commute and census: the source, its vintage (null when it is the import date) and a confidence by method. Quote it when asked where a number comes from.';
COMMENT ON COLUMN :"agent_schema".feature_sources.confidence IS
  'high = official count or survey; medium = crowd-sourced or modelled; low = topology-only estimate until timetable data is loaded.';

INSERT INTO :"agent_schema".feature_sources (feature, source, vintage, confidence) VALUES
  ('supermarkets', 'OpenStreetMap POIs (Overpass)', NULL, 'medium'),
  ('dining', 'OpenStreetMap POIs (Overpass)', NULL, 'medium'),
  ('konbini', 'OpenStreetMap POIs (Overpass)', NULL, 'medium'),
  ('cuisine_variety', 'OpenStreetMap POIs (Overpass)', NULL, 'medium'),
  ('late_night', 'OpenStreetMap POIs (Overpass), opening_hours tags', NULL, 'medium'),
  ('health', 'OpenStreetMap POIs (Overpass)', NULL, 'medium'),
  ('green_space', 'OpenStreetMap parks and green areas (Overpass)', NULL, 'medium'),
  ('residential_calm', 'MLIT A29 zoning', '2019', 'high'),
  ('road_rail_exposure', 'OpenStreetMap roads (Overpass) and MLIT N02 railways', '2025', 'medium'),
  ('bars', 'OpenStreetMap POIs (Overpass)', NULL, 'medium'),
  ('dining_reach', 'OpenStreetMap POIs (Overpass), counted over the rail catchment', NULL, 'medium'),
  ('connectedness', 'Rail topology from MLIT N02, no timetables', '2025', 'low'),
  ('safety', 'Tokyo Metropolitan Government earthquake risk survey, MLIT A31a flood zones, Metropolitan Police Department crime counts', '9th round / 2025 / R7', 'medium'),
  ('rent', 'e-Stat Housing and Land Survey ward rents scaled by MLIT L01 land prices', '2023 / 2026', 'medium'),
  ('commute', 'Rail topology from MLIT N02, no timetables', '2025', 'low'),
  ('census', 'e-Stat 2020 Population Census, small-area tables', '2020', 'high');

SELECT grant_agent_read_access();
