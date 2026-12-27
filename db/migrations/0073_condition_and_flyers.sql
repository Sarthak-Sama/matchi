-- What the owner's marks taught about how worn a room looks. Numbers only: no photo, address or
-- home. Without an active row the worker uses its untaught start.
CREATE TABLE IF NOT EXISTS public.condition_models (
  model_id text PRIMARY KEY,
  embedding_model text NOT NULL,
  weights bytea NOT NULL,                -- 768 little-endian 32-bit floats
  offsets jsonb NOT NULL,                -- kind of room -> the number added for it
  sd real NOT NULL CHECK (sd > 0),
  marks int NOT NULL,
  active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS condition_models_active_idx
  ON public.condition_models (active) WHERE active;

-- What one flyer says about a home's fees, each with the words it was read from, so the same flyer
-- is not paid for twice. The picture itself is never kept. Goes when the room goes.
CREATE TABLE IF NOT EXISTS public.flyer_readings (
  room_id bigint NOT NULL REFERENCES public.rooms ON DELETE CASCADE,
  url text NOT NULL,
  rent_yen int,
  fees jsonb NOT NULL DEFAULT '[]',      -- [{fee, yen | months, quote}]
  read_at timestamptz NOT NULL,
  PRIMARY KEY (room_id, url)
);

DO $$
DECLARE
  has_agent_role boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro');
  one text;
BEGIN
  FOREACH one IN ARRAY ARRAY['condition_models', 'flyer_readings'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', one);
    IF has_agent_role THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM matchi_agent_ro', one);
    END IF;
  END LOOP;
END;
$$;
