-- The flats whose other adverts one search has asked for, so each is looked up once a day. A flat
-- is written as its ward, layout, size and rent; nothing here says who found it.
ALTER TABLE public.live_looks ADD COLUMN IF NOT EXISTS proofs text[] NOT NULL DEFAULT '{}';
