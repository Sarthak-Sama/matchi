-- Stations and trains around the 23 wards, about 40 km from Tokyo Station, for places people
-- travel to. Kept apart from station_groups on purpose: whatever picks where to live reads
-- station_groups, so none of these can become a home, an area or a ward to search.
--
-- An edge may start at a station of station_groups. Its id is not a foreign key, because
-- import:mlit replaces those rows; run import:wider-rail again after import:transit.
--
-- peak_minutes: the time from each station inside the wards, by its id, first wait included. Empty
-- for a station past the edge of our trains, which is kept only so its name is known.

CREATE TABLE IF NOT EXISTS public.wider_stations (
  station_group_id text PRIMARY KEY,
  name_ja text NOT NULL,
  name_en text NOT NULL,
  aliases text[] NOT NULL DEFAULT '{}',
  point geometry(Point, 4326) NOT NULL,
  peak_minutes jsonb NOT NULL DEFAULT '{}',
  source text NOT NULL,
  source_updated_at timestamptz,
  imported_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wider_stations_point_geog_idx
  ON public.wider_stations USING gist ((point::geography));

CREATE TABLE IF NOT EXISTS public.wider_lines (
  rail_line_id text PRIMARY KEY,
  operator text NOT NULL,
  name_ja text NOT NULL,
  name_en text
);

CREATE TABLE IF NOT EXISTS public.wider_rail_edges (
  from_station_group_id text NOT NULL,
  to_station_group_id text NOT NULL,
  rail_line_id text,
  edge_type text NOT NULL CHECK (edge_type IN ('ride', 'transfer')),
  peak_travel_minutes double precision NOT NULL CHECK (peak_travel_minutes >= 0),
  offpeak_travel_minutes double precision NOT NULL CHECK (offpeak_travel_minutes >= 0),
  peak_wait_minutes double precision NOT NULL DEFAULT 0,
  offpeak_wait_minutes double precision NOT NULL DEFAULT 0,
  confidence text NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
  source text NOT NULL,
  CHECK (edge_type = 'transfer' OR rail_line_id IS NOT NULL),
  UNIQUE NULLS NOT DISTINCT (from_station_group_id, to_station_group_id, rail_line_id)
);

-- Weekday morning minutes to any station a person may travel to, always from inside the wards.
CREATE OR REPLACE VIEW public.station_peak_minutes AS
  SELECT from_station_group_id, to_station_group_id, minutes
  FROM public.station_travel_times
  WHERE period = 'peak'
  UNION ALL
  SELECT origin.key, w.station_group_id, origin.value::double precision
  FROM public.wider_stations w, jsonb_each_text(w.peak_minutes) AS origin;

-- Every station a person may travel to.
CREATE OR REPLACE VIEW public.destination_stations AS
  SELECT station_group_id, name_ja, name_en, aliases, point, true AS in_wards
  FROM public.station_groups
  UNION ALL
  SELECT station_group_id, name_ja, name_en, aliases, point, false
  FROM public.wider_stations WHERE peak_minutes <> '{}';

REVOKE ALL ON public.wider_stations, public.wider_lines, public.wider_rail_edges,
  public.station_peak_minutes, public.destination_stations FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    REVOKE ALL ON public.wider_stations, public.wider_lines, public.wider_rail_edges,
      public.station_peak_minutes, public.destination_stations FROM matchi_agent_ro;
  END IF;
END;
$$;
