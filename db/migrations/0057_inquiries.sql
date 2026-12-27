-- Inquiries a signed-in person sends to an operator through Matchi, and what comes back. Off unless
-- both the switch is on and legal_clearances (0056) has a row, for sending and for replies each.
--
-- draft -> approved -> sending -> sent -> replied. approval_hash covers the exact recipient, reply
-- address, subject and text, so a change to any of them ends the approval. A row left at 'sending'
-- may have gone out, and is never sent again.
--
-- Additive, never readable by the model's role, schema-qualified and idempotent, like 0019.

-- Where a site's operator takes inquiries, as their own page or feed states it. No row means Matchi
-- does not offer to send. Deleting the row stops all mail to them, also what is already approved.
CREATE TABLE IF NOT EXISTS public.operator_contacts (
  source_id text PRIMARY KEY REFERENCES public.listing_sources ON DELETE CASCADE,
  email text NOT NULL CHECK (email ~ '^[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}$'),
  found_on text NOT NULL CHECK (found_on ~ '^https?://[^@\s]+$'),  -- on the operator's own site
  read_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.inquiries (
  inquiry_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  session_id uuid REFERENCES public.agent_sessions ON DELETE SET NULL,
  house_id bigint REFERENCES public.houses ON DELETE SET NULL,
  home_name text NOT NULL,
  to_address text NOT NULL,
  to_found_on text NOT NULL,
  reply_to text NOT NULL UNIQUE,               -- a random address, so it is a secret
  subject text NOT NULL CHECK (subject !~ '[\r\n]'),
  body text NOT NULL,
  state text NOT NULL DEFAULT 'draft'
    CHECK (state IN ('draft','approved','sending','sent','replied')),
  approval_hash text,
  approved_at timestamptz,
  problem text CHECK (problem IN ('switched_off','approval_expired','changed','recipient_changed',
    'daily_limit','mail_refused')),
  tried_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, house_id),
  CHECK ((state = 'draft') = (approval_hash IS NULL)),
  CHECK ((approval_hash IS NULL) = (approved_at IS NULL))
);
CREATE INDEX IF NOT EXISTS inquiries_session_idx ON public.inquiries (session_id);
CREATE INDEX IF NOT EXISTS inquiries_house_idx ON public.inquiries (house_id);
CREATE INDEX IF NOT EXISTS inquiries_tried_idx ON public.inquiries (tried_at);

-- A mail that reached an inquiry's reply address. All of it was written by somebody else.
CREATE TABLE IF NOT EXISTS public.inquiry_messages (
  mail_id text NOT NULL CHECK (length(mail_id) <= 64),  -- the mail service's id, to know a repeat
  inquiry_id uuid NOT NULL REFERENCES public.inquiries ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','read','dropped')),
  from_address text,
  from_operator boolean NOT NULL DEFAULT false,  -- signed by the operator's own domain or address
  subject text,
  body text,
  facts jsonb NOT NULL DEFAULT '[]',             -- each with the sentence it came from
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mail_id, inquiry_id)
);
CREATE INDEX IF NOT EXISTS inquiry_messages_inquiry_idx
  ON public.inquiry_messages (inquiry_id, received_at);

DO $$
DECLARE
  has_agent_role boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro');
  one text;
BEGIN
  FOREACH one IN ARRAY ARRAY['operator_contacts', 'inquiries', 'inquiry_messages'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', one);
    IF has_agent_role THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM matchi_agent_ro', one);
    END IF;
  END LOOP;
END;
$$;
