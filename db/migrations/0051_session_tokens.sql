-- Tokens a chat session has used (finding H19): the loop stops a session that
-- reaches its cap. Additive, so schema_version stays as it is.

ALTER TABLE public.agent_sessions
  ADD COLUMN IF NOT EXISTS tokens_used bigint NOT NULL DEFAULT 0;
