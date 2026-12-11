-- Session versioning (plan item H14).
--
-- schema_version: the shape of the stored session. The API reads only the
-- version it knows (SESSION_SCHEMA_VERSION in api/src/agent/session.ts) and
-- answers 410 SESSION_OUTDATED for any other, instead of silently resetting.
-- data_release: the data release the session was last saved under
-- (public.data_releases.id); when it differs from the live release the API
-- recomputes the stored anchor travel times before restoring the engine.
-- Rows made before this migration are version 1 with no release.
--
-- In public like 0019, schema-qualified and idempotent.

ALTER TABLE public.agent_sessions
  ADD COLUMN IF NOT EXISTS schema_version int NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS data_release text;

COMMENT ON COLUMN public.agent_sessions.schema_version IS
  'Shape of the stored state. A version the API does not know gets 410 SESSION_OUTDATED.';
COMMENT ON COLUMN public.agent_sessions.data_release IS
  'public.data_releases.id at the last save; a mismatch with the live release recomputes anchor_times on load.';
