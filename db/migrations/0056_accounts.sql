-- Accounts: who is signed in, and what belongs to them.
--
-- The auth schema is Better Auth's, with our names for its columns (api/src/auth/auth.ts maps
-- them). An "account" everywhere else means a row of auth.users; auth.accounts holds the outside
-- sign-ins, such as Google, tied to one. Sign-in links are kept only as a hash.
--
-- Everything a person owns refers to auth.users with ON DELETE CASCADE, so deleting that one row
-- ends their sessions and removes their things. agent_events and session_outcomes have no such
-- reference (0020, 0038) and are deleted by the code that deletes an account.
--
-- Additive: a conversation with no account_id works as before. Never readable by the model's role,
-- schema-qualified and idempotent, like 0019.

CREATE SCHEMA IF NOT EXISTS auth;

CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL DEFAULT false,
  image text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  ip_address text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON auth.sessions (user_id);

-- The token columns belong to the library. Matchi uses Google only to learn who someone is, so
-- they stay empty.
CREATE TABLE IF NOT EXISTS auth.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  provider_id text NOT NULL,
  account_id text NOT NULL,
  access_token text, refresh_token text, id_token text,
  access_token_expires_at timestamptz, refresh_token_expires_at timestamptz,
  scope text, password text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, account_id)
);
CREATE INDEX IF NOT EXISTS accounts_user_idx ON auth.accounts (user_id);

CREATE TABLE IF NOT EXISTS auth.verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text NOT NULL,
  value text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verifications_identifier_idx ON auth.verifications (identifier);

CREATE TABLE IF NOT EXISTS auth.passkeys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  name text,
  public_key text NOT NULL,
  credential_id text NOT NULL UNIQUE,
  counter bigint NOT NULL,
  device_type text NOT NULL,
  backed_up boolean NOT NULL,
  transports text,
  aaguid text,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS passkeys_user_idx ON auth.passkeys (user_id);

-- Attempts per network address and path, and sign-in emails per address. An email address appears
-- only as a keyed hash.
CREATE TABLE IF NOT EXISTS auth.rate_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  count int NOT NULL,
  last_request bigint NOT NULL                 -- milliseconds since 1970
);

ALTER TABLE public.agent_sessions
  ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES auth.users ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS title text;
CREATE INDEX IF NOT EXISTS agent_sessions_account_idx
  ON public.agent_sessions (account_id, updated_at DESC) WHERE account_id IS NOT NULL;

ALTER TABLE public.watches
  ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES auth.users ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS watches_account_idx
  ON public.watches (account_id) WHERE account_id IS NOT NULL;

-- What Matchi remembers: one profile fact or one piece of evidence a row. It outlives the
-- conversation it came from. item_key is that item's id there, so keeping it again adds nothing.
CREATE TABLE IF NOT EXISTS public.memories (
  memory_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  item jsonb NOT NULL,
  item_key text NOT NULL,
  source_session uuid REFERENCES public.agent_sessions ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, source_session, item_key)
);
CREATE INDEX IF NOT EXISTS memories_newest_idx ON public.memories (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS memories_source_idx ON public.memories (source_session);

-- What an account may use. A grant by hand and a subscription can both stand; until NULL means it
-- does not end.
CREATE TABLE IF NOT EXISTS public.entitlements (
  account_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  feature text NOT NULL,
  source text NOT NULL CHECK (source IN ('grant','subscription')),
  until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, feature, source)
);

-- Everything that costs something, one row each, for quotas and for the cost of a member.
-- account_id is NULL for work done for nobody in particular.
CREATE TABLE IF NOT EXISTS public.usage_ledger (
  ledger_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id uuid REFERENCES auth.users ON DELETE CASCADE,
  kind text NOT NULL,
  units int NOT NULL DEFAULT 1 CHECK (units >= 0),
  tokens int NOT NULL DEFAULT 0 CHECK (tokens >= 0),
  yen numeric(12,4) NOT NULL DEFAULT 0 CHECK (yen >= 0),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS usage_ledger_account_idx ON public.usage_ledger (account_id, kind, at);
CREATE INDEX IF NOT EXISTS usage_ledger_at_idx ON public.usage_ledger (at);

-- A picture someone gave to show their taste: 512 px, at most 80 KB, and what the photo model made
-- of it.
CREATE TABLE IF NOT EXISTS public.taste_uploads (
  upload_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  image bytea NOT NULL CHECK (octet_length(image) <= 81920),
  mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','ready','failed')),
  embedding bytea, embedding_model text, style real[], style_space text, word_scores real[],
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS taste_uploads_account_idx ON public.taste_uploads (account_id);

-- The second lock on these features, beside their environment flag: which opinion allows it, and
-- when it was given. No row means off.
CREATE TABLE IF NOT EXISTS public.legal_clearances (
  feature text PRIMARY KEY
    CHECK (feature IN ('inquiry_send','reply_reading','billing','card_photos')),
  opinion text NOT NULL CHECK (opinion <> ''),
  opinion_date date NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

-- Private addresses for a site's own new-listing emails. The token is the address, so it is a
-- secret; it stops working at until.
CREATE TABLE IF NOT EXISTS public.mail_doors (
  token text PRIMARY KEY CHECK (length(token) >= 32),
  account_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_doors_account_idx ON public.mail_doors (account_id);

REVOKE ALL ON SCHEMA auth FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA auth FROM PUBLIC;
DO $$
DECLARE
  has_agent_role boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro');
  owned_table text;
BEGIN
  IF has_agent_role THEN
    REVOKE ALL ON SCHEMA auth FROM matchi_agent_ro;
    REVOKE ALL ON ALL TABLES IN SCHEMA auth FROM matchi_agent_ro;
  END IF;
  FOREACH owned_table IN ARRAY ARRAY['memories', 'entitlements', 'usage_ledger', 'taste_uploads',
                                     'legal_clearances', 'mail_doors'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', owned_table);
    IF has_agent_role THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM matchi_agent_ro', owned_table);
    END IF;
  END LOOP;
END;
$$;
