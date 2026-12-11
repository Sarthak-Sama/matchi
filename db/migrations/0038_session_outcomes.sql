-- Consented session outcomes (finding R15): the labelled data the archetype mix
-- and scale priors are fitted from (scripts/src/fit-priors.ts).
--
-- One row per session, written only after the person ticked "share my
-- answers" and only by the API; unticking deletes the row. It holds the
-- structured profile and evidence log (the evidence `quote` text and anchor
-- labels are removed before the write), the shortlist last shown and the area
-- the person settled on, and the anchor travel times the engine was given, so
-- the fit can replay the session without the transit graph. No chat messages.
--
-- In public like 0019, never readable by the model's role, schema-qualified and
-- idempotent. session_id is not a foreign key: agent_sessions rows are deleted
-- after 7 days and an outcome outlives them.

CREATE TABLE IF NOT EXISTS public.session_outcomes (
  session_id uuid PRIMARY KEY,
  consent boolean NOT NULL DEFAULT true CHECK (consent),
  profile jsonb NOT NULL,
  evidence jsonb NOT NULL,
  shortlist jsonb NOT NULL DEFAULT '[]',
  final_pick text,
  anchor_times jsonb NOT NULL DEFAULT '{}',
  data_release text,
  engine_seed bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS session_outcomes_created_at_idx ON public.session_outcomes (created_at);

COMMENT ON TABLE public.session_outcomes IS
  'Consented, structured session outcomes for fitting the archetype mix and scale priors. profile and evidence are the engine SessionState without free text; shortlist is the locality ids last shown; final_pick the one the person settled on (null until they pick); anchor_times as in agent_sessions; data_release the release those times and ids belong to. Rows exist only while the person''s consent stands.';

REVOKE ALL ON public.session_outcomes FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    REVOKE ALL ON public.session_outcomes FROM matchi_agent_ro;
  END IF;
END;
$$;
