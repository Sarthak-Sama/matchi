-- Homes taken down on request. Every writer of homes reads this, so a later crawl, look, feed,
-- mail or extension page cannot bring one back. No personal details: who asked is a role.
CREATE TABLE IF NOT EXISTS public.blocked_homes (
  block_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  address text NOT NULL,                       -- as the owner gave it
  address_keys text[] NOT NULL DEFAULT '{}',   -- every page it has: host without www, then path
  source_id text,                              -- with house_key: the home however it is reached
  house_key text,
  room_key text,                               -- set when only one room is blocked
  removed text[] NOT NULL DEFAULT '{}',        -- the house ids taken away, "m:…" for handed-over ones
  reason text NOT NULL CHECK (reason <> ''),
  asked_by text NOT NULL CHECK (asked_by <> ''),
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  REVOKE ALL ON public.blocked_homes FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    REVOKE ALL ON public.blocked_homes FROM matchi_agent_ro;
  END IF;
END;
$$;
