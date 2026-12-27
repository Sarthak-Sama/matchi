-- Fees nobody stated are estimated from the fees others did. The hand-set guess is kept beside
-- what was learned, so that each night starts from it again and never from its own last answer.
ALTER TABLE public.fee_priors ADD COLUMN IF NOT EXISTS guess jsonb;

-- The same for one site's own homes, which mostly share their fees. An estimate, never a fact.
CREATE TABLE IF NOT EXISTS public.source_fee_priors (
  source_id text NOT NULL REFERENCES public.listing_sources ON DELETE CASCADE,
  home_type text NOT NULL CHECK (home_type IN ('share_house','apartment','house')),
  fee text NOT NULL, p_zero real NOT NULL, median_yen int, median_rent_months real,
  sigma real NOT NULL, n int NOT NULL, PRIMARY KEY (source_id, home_type, fee));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    REVOKE ALL ON public.source_fee_priors FROM matchi_agent_ro;
  END IF;
END $$;
