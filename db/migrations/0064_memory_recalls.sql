-- What recall put into a conversation, as it put it there. Keeping that conversation's memories
-- again can then tell what was only remembered from what the person said or changed.

CREATE TABLE IF NOT EXISTS public.memory_recalls (
  session_id uuid NOT NULL REFERENCES public.agent_sessions ON DELETE CASCADE,
  item_key text NOT NULL,
  -- No reference: the record must outlast a memory its source conversation takes back.
  memory_id uuid NOT NULL,
  item jsonb NOT NULL,
  PRIMARY KEY (session_id, item_key)
);
CREATE INDEX IF NOT EXISTS memory_recalls_memory_idx ON public.memory_recalls (memory_id);

REVOKE ALL ON public.memory_recalls FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    REVOKE ALL ON public.memory_recalls FROM matchi_agent_ro;
  END IF;
END;
$$;
