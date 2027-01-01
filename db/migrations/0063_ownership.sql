-- Finding one conversation's events and reports, for deleting and exporting an account. Without these
-- each conversation deleted reads both tables whole.
--
-- Additive, schema-qualified and idempotent, like 0019.

CREATE INDEX IF NOT EXISTS agent_events_session_idx
  ON public.agent_events (session_id) WHERE session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS availability_checks_session_idx
  ON public.availability_checks (session_id) WHERE session_id IS NOT NULL;
