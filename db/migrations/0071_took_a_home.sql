-- "Did you take one of these?", asked once, thirty days after someone saved or watched a home.
--
-- When the question was answered or dismissed. It is on the conversation and not on the outcome,
-- because an outcome goes when consent is withdrawn and the question must still not come back.
-- The answer itself goes in session_outcomes.final_pick, as 'home:' and the home's id, or
-- 'home:none'. An area's id has no such prefix.
--
-- Additive, schema-qualified and idempotent, like 0019.

ALTER TABLE public.agent_sessions ADD COLUMN IF NOT EXISTS took_answered_at timestamptz;

COMMENT ON COLUMN public.session_outcomes.home_shown IS
  'Each screen of homes a choice was made from, and the one on screen now: [{n, homes}], every home with the numbers it then had. No look, name, address or link.';
COMMENT ON COLUMN public.session_outcomes.home_actions IS
  'What was done with those homes: [{id, kind, house, over, reason, screen}]. screen is null when the choice was made before consent or off the screen.';
