-- Hilliness and building age (finding D12).
--
-- locality_terrain: slope and elevation of the land inside each locality, from
-- the GSI 5 m elevation tiles (国土地理院 標高タイル dem5a_png). Filled by
-- `pnpm import:terrain` after `pnpm fetch:dem`.
-- ward_building_age: dwellings by period built, per ward, from the 2023
-- 住宅・土地統計調査 (table 0004021711). The survey publishes no finer level: a
-- town (町丁) figure does not exist in any public source (PLATEAU Tokyo 23-ku
-- carries no construction year), so building age is a WARD figure and is shown
-- as one. Filled by `pnpm import:building-age`.
--
-- Both are read by the API feature store with a query of their own, so the
-- agent.area_features view and its schema version are unchanged.

CREATE TABLE locality_terrain (
  locality_id text PRIMARY KEY REFERENCES localities (locality_id) ON DELETE CASCADE,
  slope_median_pct real NOT NULL CHECK (slope_median_pct >= 0),
  slope_p90_pct real NOT NULL CHECK (slope_p90_pct >= 0),
  elevation_median_m real NOT NULL,
  -- Elevation spread inside the locality: p90 minus p10, metres.
  relief_m real NOT NULL CHECK (relief_m >= 0),
  sample_count integer NOT NULL CHECK (sample_count > 0),
  source text NOT NULL,
  vintage text NOT NULL
);

COMMENT ON TABLE locality_terrain IS
  'Land slope (percent, rise over run) and elevation per locality, from sample points about 12 m apart on the GSI 5 m DEM. Slope uses Horn''s method over about 8 m. It is the slope of the land surface, not of a particular street.';
COMMENT ON COLUMN locality_terrain.slope_median_pct IS 'Median land slope in percent over the locality''s sample points.';
COMMENT ON COLUMN locality_terrain.slope_p90_pct IS '90th percentile slope in percent: how steep the steeper tenth of the land is.';
COMMENT ON COLUMN locality_terrain.relief_m IS 'Elevation p90 minus p10 inside the locality, metres.';
COMMENT ON COLUMN locality_terrain.sample_count IS 'Sample points with elevation data inside the locality polygon.';

CREATE TABLE ward_building_age (
  ward_code text PRIMARY KEY REFERENCES wards (ward_code),
  dwellings_total integer NOT NULL CHECK (dwellings_total > 0),
  -- Dwellings by period built; the survey also counts dwellings of unknown age, so these sum to less than dwellings_total.
  built_to_1970 integer NOT NULL,
  built_1971_1980 integer NOT NULL,
  built_1981_1990 integer NOT NULL,
  built_1991_2000 integer NOT NULL,
  built_2001_2010 integer NOT NULL,
  built_2011_2020 integer NOT NULL,
  built_2021_2023 integer NOT NULL,
  -- Derived: share (0 to 1) of dwellings with a known period built before 1981 (the old earthquake code) and since 2001.
  share_before_1981 real NOT NULL CHECK (share_before_1981 BETWEEN 0 AND 1),
  share_since_2001 real NOT NULL CHECK (share_since_2001 BETWEEN 0 AND 1),
  -- Median year built, interpolated inside the period that holds the median.
  median_year_built real NOT NULL,
  source text NOT NULL,
  vintage text NOT NULL
);

COMMENT ON TABLE ward_building_age IS
  'Dwellings by period built per ward, 2023 住宅・土地統計調査 (sample survey). Ward level only; every locality in a ward shares the figure.';
COMMENT ON COLUMN ward_building_age.median_year_built IS 'Median year built, linearly interpolated within the period that holds the median dwelling.';

-- grant_agent_read_access() covers the agent schema only; these tables are in public.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    GRANT SELECT ON locality_terrain, ward_building_age TO matchi_agent_ro;
  END IF;
END;
$$;
