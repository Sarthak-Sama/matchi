-- Alerts by email, for people with an account who ask for them.
--
-- An email is one more notifications row, so it is written down before it is sent like a push. One
-- person hears of one opening by email once, however many of their conversations watch it.
--
-- unsubscribe_token is in every email's unsubscribe link. It can only turn these emails off.
--
-- Additive, never readable by the model's role, schema-qualified and idempotent, like 0019.

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_channel_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_channel_check CHECK (channel IN ('push','page','email'));
-- Set on email rows only.
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES auth.users ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS notifications_email_once_idx
  ON public.notifications (account_id, dedupe_key) WHERE channel = 'email';

-- No row means no email.
CREATE TABLE IF NOT EXISTS public.alert_preferences (
  account_id uuid PRIMARY KEY REFERENCES auth.users ON DELETE CASCADE,
  email boolean NOT NULL DEFAULT false,
  unsubscribe_token text NOT NULL UNIQUE
    DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON public.alert_preferences FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    REVOKE ALL ON public.alert_preferences FROM matchi_agent_ro;
  END IF;
END;
$$;
