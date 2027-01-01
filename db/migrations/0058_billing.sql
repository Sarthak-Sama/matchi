-- Payments. Stripe holds the card, the invoices and the truth about a subscription. Here is only
-- which Stripe customer an account is, and what Stripe last said about what it pays for. Access
-- itself is the 'subscription' row in public.entitlements, written in the same transaction.
--
-- Stripe's customer is made for one account and kept here before anybody can pay, so a payment is
-- filed by this row and never by anything the browser or an event claims.
--
-- Additive, schema-qualified and idempotent. Never readable by the model's role.

CREATE TABLE IF NOT EXISTS public.subscriptions (
  account_id uuid PRIMARY KEY REFERENCES auth.users ON DELETE CASCADE,
  customer_id text UNIQUE,
  subscription_id text UNIQUE,                 -- NULL until something was bought
  state text CHECK (state IN ('active','ending','payment_failed','ended')),
  paid_until timestamptz,                      -- the end of the last period that was paid
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((subscription_id IS NULL) = (state IS NULL))
);

-- Events already applied, so a repeat changes nothing. No account and no content.
CREATE TABLE IF NOT EXISTS public.billing_events (
  event_id text PRIMARY KEY,
  type text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON public.subscriptions, public.billing_events FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    REVOKE ALL ON public.subscriptions, public.billing_events FROM matchi_agent_ro;
  END IF;
END;
$$;
