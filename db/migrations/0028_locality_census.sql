-- 2020 census age and nationality shares per locality (plan D12), loaded by
-- `pnpm import:census` from the e-Stat small-area tables.

CREATE TABLE locality_census (
  locality_id text PRIMARY KEY REFERENCES localities(locality_id) ON DELETE CASCADE,
  share_age_0_14 real CHECK (share_age_0_14 BETWEEN 0 AND 1),
  share_age_20_39 real CHECK (share_age_20_39 BETWEEN 0 AND 1),
  share_age_65_plus real CHECK (share_age_65_plus BETWEEN 0 AND 1),
  share_foreign real CHECK (share_foreign BETWEEN 0 AND 1),
  source text NOT NULL,
  vintage text NOT NULL
);

COMMENT ON TABLE locality_census IS
  'Age and nationality shares of residents per locality, from the census small-area tables (all chome of a locality summed). A missing row means the source had no match for the locality, not zero.';
COMMENT ON COLUMN locality_census.share_age_0_14 IS 'Residents aged 0 to 14 over total residents (0 to 1).';
COMMENT ON COLUMN locality_census.share_age_20_39 IS 'Residents aged 20 to 39 over total residents (0 to 1).';
COMMENT ON COLUMN locality_census.share_age_65_plus IS 'Residents aged 65 and over over total residents (0 to 1).';
COMMENT ON COLUMN locality_census.share_foreign IS 'Residents with foreign nationality over total residents (0 to 1).';
COMMENT ON COLUMN locality_census.source IS 'Table the shares came from, for example the e-Stat file name.';
COMMENT ON COLUMN locality_census.vintage IS 'Census year, for example 2020.';

SELECT grant_agent_read_access();
