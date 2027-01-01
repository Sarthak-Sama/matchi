-- Homes: where they come from, what they cost, what they look like.
--
-- One row per change, never per crawl. A fee nobody stated is kept as
-- "unknown" in rooms.fees, never as 0 and never left out. Nothing about who
-- lives in a house is stored. Rows from a source that is only looked up live
-- carry houses.expires_at and are deleted within a day.
--
-- In public like 0019, never readable by the model's role, schema-qualified and
-- idempotent.

CREATE TABLE IF NOT EXISTS public.listing_sources (
  source_id text PRIMARY KEY, name text NOT NULL, url text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('owner','agent','portal','sample')),       -- who is speaking
  door text NOT NULL DEFAULT 'never' CHECK (door IN ('stored','live','never')), -- how Matchi may open it
  permission text NOT NULL DEFAULT 'none' CHECK (permission IN
    ('none','no_ban_found','rights_reserved','says_yes','terms_allow','written','sample')),
  permission_ref text, terms_checked_at date, robots_checked_at timestamptz, owner_ok_at date,
  keep_hours int,                                           -- NULL: keep facts and refresh them
  gone_tau_days real NOT NULL DEFAULT 14,                  -- how fast a free room usually goes
  still_free real NOT NULL DEFAULT 1,                       -- share of its "free" rooms the owner confirms
  photo_display text NOT NULL DEFAULT 'none'              -- 2.6, rule 4. Always loaded from the site
    CHECK (photo_display IN ('none','owner','preview','full')),
  min_gap_ms int NOT NULL DEFAULT 3000, next_request_at timestamptz NOT NULL DEFAULT now(),
  max_pages_a_day int NOT NULL DEFAULT 5000, paused_until timestamptz,
  check_max_age_minutes int NOT NULL DEFAULT 1440, enabled boolean NOT NULL DEFAULT false,
  CHECK (NOT enabled OR (permission <> 'none' AND door <> 'never')),
  CHECK (permission NOT IN ('no_ban_found','rights_reserved')
         OR (photo_display <> 'full' AND terms_checked_at IS NOT NULL)),
  CHECK (permission <> 'rights_reserved' OR (door <> 'stored' AND coalesce(keep_hours, 999) <= 24
         AND max_pages_a_day <= 200 AND (NOT enabled OR owner_ok_at IS NOT NULL))),
  CHECK ((kind = 'sample') = (permission = 'sample'))
);
CREATE TABLE IF NOT EXISTS public.houses (
  house_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id text NOT NULL REFERENCES public.listing_sources, source_key text NOT NULL,
  duplicate_of bigint REFERENCES public.houses, operator text NOT NULL,
  name_ja text NOT NULL, name_en text, url text NOT NULL,
  home_type text NOT NULL CHECK (home_type IN ('share_house','apartment','house')),
  address text, point geometry(Point,4326), point_precision text
    CHECK (point_precision IN ('block','town','station')),
  locality_id text REFERENCES public.localities,
  access jsonb NOT NULL DEFAULT '[]',          -- [{stationGroupId, walkMinutes, stated}]
  year_built int, year_renovated int, residents int, showers int,
  facilities text[] NOT NULL DEFAULT '{}',
  facts jsonb NOT NULL DEFAULT '{}',           -- {fact: true|false|number}; a missing key means "not stated"
  style real[], style_space text, style_photos int NOT NULL DEFAULT 0,
  word_scores real[],                          -- one per style word, in taste_spaces order
  condition real, condition_sd real, looks jsonb NOT NULL DEFAULT '[]',  -- [{word, photoIds}]
  source_updated_on date, expires_at timestamptz,   -- expires_at is set on door 2 rows
  updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (source_id, source_key)
);
CREATE TABLE IF NOT EXISTS public.rooms (
  room_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  house_id bigint NOT NULL REFERENCES public.houses ON DELETE CASCADE, source_key text NOT NULL,
  label text, room_type text NOT NULL CHECK (room_type IN ('private','shared','dorm','unit')),
  layout text, size_sqm real, floor int,
  own_bath boolean, own_toilet boolean, own_kitchen boolean, furnished boolean,
  rent_yen int, fees jsonb NOT NULL,           -- FeesSchema; every fee key is always present
  rent_terms jsonb NOT NULL DEFAULT '[]',      -- [{fromMonths, toMonths, rentYen, monthlyFeesYen}]
  monthly_known_yen int, sunk_known_yen int, cash_known_yen int, unknown_fees int NOT NULL,
  min_months int, max_months int, term_months int, available_from date,
  status text NOT NULL CHECK (status IN ('open','closed','unknown')),
  bedrooms jsonb NOT NULL DEFAULT '[]',        -- [{tatami, ownDoor}]; ownDoor is null until the plan is read
  facts jsonb NOT NULL DEFAULT '{}',           -- as on houses; the room's own value wins
  style real[], word_scores real[], condition real, condition_sd real,  -- flats: each one is photographed itself
  looks jsonb NOT NULL DEFAULT '[]', preview_url text, closer_at timestamptz,  -- when its own page was read
  advertiser text, advert_updated_on date,     -- the agent named on the advert, and its date
  twin_of bigint REFERENCES public.rooms,      -- another advert for the same room
  reported_gone_at timestamptz,
  bait_risk real, first_seen_at timestamptz NOT NULL, last_seen_at timestamptz NOT NULL,
  checked_at timestamptz, check_result text CHECK (check_result IN ('open','closed','failed')),
  updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (house_id, source_key)
);
CREATE INDEX IF NOT EXISTS houses_updated_at_idx ON public.houses (updated_at);
CREATE INDEX IF NOT EXISTS houses_expires_at_idx ON public.houses (expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS rooms_updated_at_idx ON public.rooms (updated_at);
CREATE INDEX IF NOT EXISTS rooms_twin_of_idx ON public.rooms (twin_of) WHERE twin_of IS NOT NULL;
CREATE TABLE IF NOT EXISTS public.room_changes (   -- one row per change, never per crawl
  room_id bigint NOT NULL REFERENCES public.rooms ON DELETE CASCADE, at timestamptz NOT NULL,
  status text NOT NULL, rent_yen int, PRIMARY KEY (room_id, at));
CREATE TABLE IF NOT EXISTS public.house_photos (
  photo_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  house_id bigint NOT NULL REFERENCES public.houses ON DELETE CASCADE,
  room_id bigint REFERENCES public.rooms ON DELETE CASCADE,   -- set for a flat's own photos
  url text NOT NULL, sha256 text, phash bigint, credit text,
  room_type text, quality real, condition real, confidence real, tags text[],
  embedding bytea, embedding_model text, style real[], style_space text, UNIQUE (house_id, url));
CREATE TABLE IF NOT EXISTS public.taste_spaces (
  space_id text PRIMARY KEY, embedding_model text NOT NULL, dims int NOT NULL,
  projection bytea NOT NULL, room_means jsonb NOT NULL, house_cov real[] NOT NULL,
  words jsonb NOT NULL,                        -- word -> its 768 numbers, for scoring photos
  grid jsonb NOT NULL,                         -- 12 representative photo ids per home type
  translate_from jsonb NOT NULL DEFAULT '{}',  -- older space -> matrix
  active boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS taste_spaces_one_active_idx ON public.taste_spaces (active) WHERE active;
CREATE TABLE IF NOT EXISTS public.fee_priors (
  home_type text, fee text, p_zero real NOT NULL, median_yen int, median_rent_months real,
  sigma real NOT NULL, n int NOT NULL, PRIMARY KEY (home_type, fee));
CREATE TABLE IF NOT EXISTS public.member_homes (          -- a listing someone handed over; private to them
  member_home_id uuid PRIMARY KEY, session_id uuid NOT NULL
    REFERENCES public.agent_sessions ON DELETE CASCADE,
  via text NOT NULL CHECK (via IN ('extension','paste','tap','photo','mail','agent')),
  site text, source_url text, seen_at timestamptz NOT NULL, home jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.availability_checks (
  check_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id bigint NOT NULL REFERENCES public.rooms ON DELETE CASCADE,
  method text NOT NULL CHECK (method IN ('page','member','feed')),
  session_id uuid REFERENCES public.agent_sessions ON DELETE SET NULL,
  result text NOT NULL, at timestamptz NOT NULL DEFAULT now(), UNIQUE (room_id, session_id));
CREATE TABLE IF NOT EXISTS public.source_pages (          -- what was opened, so nothing is opened twice in a day
  source_id text NOT NULL REFERENCES public.listing_sources ON DELETE CASCADE, url text NOT NULL,
  read_at timestamptz NOT NULL, rooms_found int, rooms_free int, ok boolean NOT NULL,
  PRIMARY KEY (source_id, url));
CREATE TABLE IF NOT EXISTS public.source_candidates (     -- operators seen in results that Matchi cannot read yet
  name text PRIMARY KEY, site text, times_seen int NOT NULL DEFAULT 1,
  first_seen date NOT NULL DEFAULT current_date,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','reading_terms','added','refused')));

CREATE INDEX IF NOT EXISTS member_homes_session_idx ON public.member_homes (session_id);
CREATE INDEX IF NOT EXISTS house_photos_room_idx ON public.house_photos (room_id) WHERE room_id IS NOT NULL;

-- Which homes were shown, in what order, and what was done with them. Kept only with consent, like the rest of the row.
ALTER TABLE public.session_outcomes ADD COLUMN IF NOT EXISTS home_shown jsonb NOT NULL DEFAULT '[]';
ALTER TABLE public.session_outcomes ADD COLUMN IF NOT EXISTS home_actions jsonb NOT NULL DEFAULT '[]';

DO $$
DECLARE
  home_table text;
BEGIN
  FOREACH home_table IN ARRAY ARRAY[
    'listing_sources',
    'houses',
    'rooms',
    'room_changes',
    'house_photos',
    'taste_spaces',
    'fee_priors',
    'member_homes',
    'availability_checks',
    'source_pages',
    'source_candidates'
  ] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', home_table);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM matchi_agent_ro', home_table);
    END IF;
  END LOOP;
END;
$$;
