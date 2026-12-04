-- A data release is one snapshot of "which source imports and which pinned
-- catalog produced the data in the database". `pnpm derive` and `pnpm
-- data:refresh` record one at the end of a run; /v1/data-status reports the
-- latest and flags it stale, and the API reloads its feature store when the
-- latest id changes. Lives in public: the agent reads it through the API pool.

CREATE TABLE data_releases (
  id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  catalog_sha text,
  import_runs jsonb NOT NULL DEFAULT '[]'::jsonb
);

COMMENT ON TABLE data_releases IS
  'One row per data refresh. id is YYYYMMDD plus 8 hex of sha1 over the latest import_runs ids and the catalog sha.';
COMMENT ON COLUMN data_releases.catalog_sha IS
  'sha1 of data/catalog.json, the pinned source releases, when the release was recorded.';
COMMENT ON COLUMN data_releases.import_runs IS
  'The latest import run of each source at that time: id, source, status, source_updated_at, finished_at.';
