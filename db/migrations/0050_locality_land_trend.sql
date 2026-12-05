-- Land-price trend per locality (finding D20).
--
-- Change in the official residential land price over 1, 5 and 10 years, from the
-- yearly prices every MLIT 地価公示 point (L01) carries since 1995. Filled by
-- `pnpm import:land-trend`. A locality takes the median over the survey points
-- inside it; with fewer than two inside, the nearest up to three points within
-- 1.5 km; otherwise it has no row. It is a fact shown to the user, not a score term.
--
-- Read by the API feature store with a query of its own, so the agent.area_features
-- view and its schema version are unchanged.

CREATE TABLE locality_land_trend (
  locality_id text PRIMARY KEY REFERENCES localities (locality_id) ON DELETE CASCADE,
  -- Percent change of the yearly price; null when no point had both years surveyed.
  change_1y_pct real,
  change_5y_pct real,
  change_10y_pct real,
  point_count integer NOT NULL CHECK (point_count > 0),
  -- Distance from the locality boundary to the nearest point used, metres (0 when a point lies inside).
  farthest_point_m real NOT NULL CHECK (farthest_point_m >= 0),
  source text NOT NULL,
  vintage text NOT NULL,
  CHECK (change_1y_pct IS NOT NULL OR change_5y_pct IS NOT NULL OR change_10y_pct IS NOT NULL)
);

COMMENT ON TABLE locality_land_trend IS
  'Median change of the MLIT 地価公示 residential land price over 1, 5 and 10 years per locality, from the survey points inside it or, failing that, the nearest few within 1.5 km. Land price, not rent or sale price.';
COMMENT ON COLUMN locality_land_trend.point_count IS 'Survey points the medians are taken over.';
COMMENT ON COLUMN locality_land_trend.farthest_point_m IS 'Metres from the locality boundary to the farthest point used; 0 when every point used lies inside, so the value is about this locality only.';

-- grant_agent_read_access() covers the agent schema only; this table is in public.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    GRANT SELECT ON locality_land_trend TO matchi_agent_ro;
  END IF;
END;
$$;
