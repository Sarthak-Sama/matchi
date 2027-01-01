-- Watching homes without an account: what a conversation watches, what opened, and where to send
-- the alert. Everything here goes with its conversation.
--
-- A house looked up live is deleted within a day, so a watch holds the house's place on its site
-- and its link, not a reference. Its name is kept only for a source Matchi may keep.
-- push_subscriptions.endpoint is a secret: whoever has it can send to that browser. It is never
-- logged or returned, and goes when the conversation's last watch ends.
--
-- In public like 0019, never readable by the model's role, schema-qualified and idempotent.

CREATE TABLE IF NOT EXISTS public.watches (
  watch_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES public.agent_sessions ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('house','top3')),
  house_id bigint, source_id text, source_key text, name text, url text,
  -- Adverts from live sources that were in the top 3 when the watch began.
  known_adverts text[] NOT NULL DEFAULT '{}',
  looked_at timestamptz,                       -- the last daily look at live sources
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'house' OR (house_id IS NOT NULL AND source_id IS NOT NULL
         AND source_key IS NOT NULL AND url IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS watches_house_idx
  ON public.watches (session_id, source_id, source_key) WHERE kind = 'house';
CREATE UNIQUE INDEX IF NOT EXISTS watches_top3_idx ON public.watches (session_id) WHERE kind = 'top3';
CREATE INDEX IF NOT EXISTS watches_source_idx ON public.watches (source_id, source_key);

-- One row per piece of news, written before anything is sent.
--   page: shown in the conversation only
--   pending -> sending -> sent, or failed. A row leaves "sending" only when the answer is known,
--   and is never sent from there again: it may already have arrived.
CREATE TABLE IF NOT EXISTS public.notifications (
  notification_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES public.agent_sessions ON DELETE CASCADE,
  -- Kept when its watch ends, so that ending and starting a watch never repeats an alert.
  watch_id bigint REFERENCES public.watches ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('house','top3')),
  dedupe_key text NOT NULL,                    -- the building and the moment it opened
  channel text NOT NULL CHECK (channel IN ('push','page')),
  state text NOT NULL CHECK (state IN ('page','pending','sending','sent','failed')),
  room_id bigint, name text, url text NOT NULL, monthly_yen int,
  opened_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), tried_at timestamptz,
  -- By conversation, not by watch: one opening can match both of a person's watches.
  UNIQUE (session_id, dedupe_key, channel)
);
CREATE INDEX IF NOT EXISTS notifications_watch_idx ON public.notifications (watch_id);

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  subscription_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES public.agent_sessions ON DELETE CASCADE,
  endpoint text NOT NULL, p256dh text NOT NULL, auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (session_id, endpoint)
);
CREATE INDEX IF NOT EXISTS push_subscriptions_endpoint_idx ON public.push_subscriptions (endpoint);

DO $$
DECLARE
  watch_table text;
BEGIN
  FOREACH watch_table IN ARRAY ARRAY['watches', 'notifications', 'push_subscriptions'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', watch_table);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM matchi_agent_ro', watch_table);
    END IF;
  END LOOP;
END;
$$;
