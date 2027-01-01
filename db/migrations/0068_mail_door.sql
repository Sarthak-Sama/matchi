-- The mail door: what arrived at a private address (mail_doors, 0056), and nothing of what it said.
--
-- An account has one address. Closing or replacing it deletes its row, and with it everything here.
-- The mail itself is never stored: the worker reads it from the mail service and keeps the homes in
-- member_homes. The one exception is message, the short words of a confirmation the person has to
-- see to finish setting up, kept a week.
--
-- Additive, never readable by the model's role, schema-qualified and idempotent, like 0019.

CREATE UNIQUE INDEX IF NOT EXISTS mail_doors_one_each_idx ON public.mail_doors (account_id);

CREATE TABLE IF NOT EXISTS public.mail_door_mails (
  mail_id text NOT NULL CHECK (length(mail_id) <= 64),  -- the mail service's id, to know a repeat
  account_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  token text NOT NULL REFERENCES public.mail_doors ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','read','dropped')),
  site text,                                   -- set once the sender is known to be a listing site
  homes int NOT NULL DEFAULT 0,
  message jsonb,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mail_id, account_id)
);
CREATE INDEX IF NOT EXISTS mail_door_mails_account_idx
  ON public.mail_door_mails (account_id, received_at DESC);
CREATE INDEX IF NOT EXISTS mail_door_mails_token_idx ON public.mail_door_mails (token);

REVOKE ALL ON public.mail_door_mails FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    REVOKE ALL ON public.mail_door_mails FROM matchi_agent_ro;
  END IF;
END;
$$;
