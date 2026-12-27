-- What a model found in an advert about a wish no fact covers, for one conversation. room_id is a
-- room's id, or "m:<uuid>" for a home handed over. advert_hash is of the words that were asked
-- about, so the same advert is not paid for twice.
--
-- In public like 0019, never readable by the model's role, schema-qualified and idempotent.

CREATE TABLE IF NOT EXISTS public.wish_answers (
  session_id uuid NOT NULL REFERENCES public.agent_sessions ON DELETE CASCADE,
  room_id text NOT NULL,
  wish text NOT NULL,
  advert_hash text NOT NULL,
  answer text NOT NULL CHECK (answer IN ('yes','no','unclear')),
  quote text,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, room_id, wish)
);

REVOKE ALL ON public.wish_answers FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    REVOKE ALL ON public.wish_answers FROM matchi_agent_ro;
  END IF;
END;
$$;
