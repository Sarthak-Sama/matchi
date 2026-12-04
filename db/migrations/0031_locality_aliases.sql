-- Colloquial neighbourhood names (Shimokita, Sancha, Nakameguro) mapped to the
-- official 町 localities they cover. alias_key is the lookup key: the romanized
-- key for Latin names and the NFKC-lowercased name for Japanese ones, so the
-- agent can match a user's spelling without a fuzzy search. Loaded by
-- `pnpm import:locality-aliases` from data/locality-aliases.csv.

CREATE TABLE locality_aliases (
  alias text NOT NULL,
  alias_key text NOT NULL,
  locality_id text NOT NULL REFERENCES localities (locality_id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'curated',
  PRIMARY KEY (alias_key, locality_id)
);

CREATE INDEX locality_aliases_alias_key_idx ON locality_aliases (alias_key);

COMMENT ON TABLE locality_aliases IS
  'Colloquial or station-area names mapped to localities. One alias can cover several localities.';
COMMENT ON COLUMN locality_aliases.alias_key IS
  'Normalized alias used for lookup: romanizedKey(alias) for Latin names, NFKC lowercase without spaces or punctuation for Japanese names.';

-- grant_agent_read_access() covers the agent schema only; this table is in public.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    GRANT SELECT ON locality_aliases TO matchi_agent_ro;
  END IF;
END;
$$;
