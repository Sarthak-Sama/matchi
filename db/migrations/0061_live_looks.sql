-- One live look at the open sites, shared by every page that asks the same search.
-- look_id is a hash of the search, so a second tab or a second person joins the
-- look that is running. The search is kept without names, points or anyone's
-- words, and nothing here points back to a conversation.
--
-- An open page keeps moving wanted_until ahead. The worker reads it before each
-- page and stops when it has passed. Rows are deleted after two days.
--
-- In public like 0019, never readable by the model's role, schema-qualified and
-- idempotent.

CREATE TABLE IF NOT EXISTS public.live_looks (
  look_id text PRIMARY KEY,
  brief jsonb NOT NULL,                          -- HuntBriefSchema, only what the sites' filters need
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','reading','stopped','done')),
  sites jsonb NOT NULL DEFAULT '[]',             -- LookSite[]: pages read and left, and why it ended
  closer bigint[] NOT NULL DEFAULT '{}',         -- rooms sent for a closer look
  checks bigint[] NOT NULL DEFAULT '{}',         -- rooms sent for a check
  wanted_until timestamptz NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON public.live_looks FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    REVOKE ALL ON public.live_looks FROM matchi_agent_ro;
  END IF;
END;
$$;
