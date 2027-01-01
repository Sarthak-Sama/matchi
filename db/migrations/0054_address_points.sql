-- Where a written address in the 23 wards is, so no address is ever sent to a
-- geocoding service. Loaded by `pnpm import:address-points` from MLIT's
-- 位置参照情報 (出典: 街区レベル位置参照情報 国土交通省, 大字・町丁目位置参照情報 国土交通省).
--
-- key is "ward code|town|chome|block" with the official town name and plain
-- numbers. A town-level row leaves block empty, and the row for a whole town
-- leaves chome empty too.
--
-- In public like 0019, never readable by the model's role, schema-qualified and
-- idempotent.

CREATE TABLE IF NOT EXISTS public.address_points (
  key text PRIMARY KEY,
  point geometry(Point,4326) NOT NULL,
  precision text NOT NULL CHECK (precision IN ('block','town')),
  vintage text NOT NULL
);

REVOKE ALL ON public.address_points FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    REVOKE ALL ON public.address_points FROM matchi_agent_ro;
  END IF;
END;
$$;
