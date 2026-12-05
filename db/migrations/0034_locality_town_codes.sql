-- National town codes for localities (plan D17), and a version for the
-- agent.area_features view.
--
-- locality_id stays the internal surrogate key: stored sessions, shortlists and
-- the code all hold it. What was missing is the join to the national small-area
-- code (e-Stat KEY_CODE), so census tables, and later PLATEAU or mesh data, no
-- longer have to be matched by name. town_code is the 9-digit town part of
-- KEY_CODE: prefecture 2 + city/ward 3 + town 4 (KEY_CODE without its 2-digit
-- chome suffix). A locality is one 町 name with its chome merged, and a few
-- cover several town codes, so this is a mapping table with town_code as the
-- key rather than a unique column on localities. Loaded by
-- `pnpm import:town-codes` from the boundary file; it is derived from localities,
-- so re-run it after `pnpm import:localities` (which replaces the locality rows
-- and, through the cascade, these).

CREATE TABLE locality_town_codes (
  town_code text PRIMARY KEY CHECK (town_code ~ '^13[0-9]{7}$'),
  locality_id text NOT NULL REFERENCES localities (locality_id) ON DELETE CASCADE,
  source text NOT NULL,
  vintage text NOT NULL
);

CREATE INDEX locality_town_codes_locality_id_idx ON locality_town_codes (locality_id);

COMMENT ON TABLE locality_town_codes IS
  'National town code (e-Stat KEY_CODE without the chome suffix, 9 digits) to locality. Many codes can map to one locality; a code maps to exactly one.';
COMMENT ON COLUMN locality_town_codes.town_code IS
  'Prefecture 2 + city/ward 3 + town 4 digits, the first 9 digits of the census small-area KEY_CODE.';
COMMENT ON COLUMN locality_town_codes.source IS 'Where the code came from, for example the boundary file.';
COMMENT ON COLUMN locality_town_codes.vintage IS 'Census year of the boundary, for example 2020.';

-- grant_agent_read_access() covers the agent schema only; this table is in public.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    GRANT SELECT ON locality_town_codes TO matchi_agent_ro;
  END IF;
END;
$$;

-- Versions of the agent.area_features column set. The view only ever appends
-- columns; each migration that does so adds a row here, and the API reads the
-- highest. Version 1 is the view of 0011 to 0028, version 2 adds the census
-- shares and household columns (0029).
CREATE TABLE :"agent_schema".feature_schema_versions (
  version int PRIMARY KEY,
  migration text NOT NULL,
  note text NOT NULL
);

INSERT INTO :"agent_schema".feature_schema_versions (version, migration, note) VALUES
  (1, '0011_agent_schema', 'Base view, land value, safety, access, daily life (0011 to 0028).'),
  (2, '0029_area_features_v2', 'Appends share_age_0_14, share_age_20_39, share_age_65_plus, share_foreign.');

COMMENT ON TABLE :"agent_schema".feature_schema_versions IS
  'One row per version of the area_features column set; the highest version is the current one.';

SELECT grant_agent_read_access();
