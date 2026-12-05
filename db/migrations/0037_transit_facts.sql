-- Commute facts the routing graph does not carry (finding R9): how crowded a
-- line is at its peak, and when the last train leaves a station. Both are
-- facts shown beside a commute; neither changes the commute minutes.

-- MLIT 都市鉄道の混雑率調査 (peak-hour congestion on the busiest section of
-- each main line), fiscal 2025. peak_rate_pct is passengers over capacity, so
-- 100 is a full seat or strap for everyone and 180 is the "arms can't move" band.
-- Loaded by `pnpm import:line-crowding` from data/line-crowding.csv. Several MLIT
-- rows can map to one rail line (JR 快速 and 緩行 share a physical line, the
-- 山手線 has two directions); the line's figure is the highest of them.
CREATE TABLE line_crowding (
  mlit_operator_ja text NOT NULL,
  mlit_line_ja text NOT NULL,
  section_ja text NOT NULL,
  peak_window text NOT NULL,
  peak_rate_pct int NOT NULL CHECK (peak_rate_pct BETWEEN 20 AND 300),
  fiscal_year int NOT NULL,
  rail_line_id text REFERENCES rail_lines (rail_line_id) ON DELETE CASCADE,
  note text,
  source text NOT NULL,
  PRIMARY KEY (mlit_operator_ja, mlit_line_ja, section_ja)
);

CREATE INDEX line_crowding_rail_line_idx ON line_crowding (rail_line_id);

COMMENT ON TABLE line_crowding IS
  'MLIT peak-hour crowding rate of the most crowded section of each main line (fiscal_year). Not per station: the rate applies to one section, usually the one nearest the centre.';
COMMENT ON COLUMN line_crowding.peak_rate_pct IS 'Peak hour load over capacity, percent (MLIT 混雑率).';
COMMENT ON COLUMN line_crowding.rail_line_id IS 'Our rail line this row describes; NULL when the MLIT line is not in the routing graph.';

-- Last weekday departure per station, line and direction, from the operators'
-- public timetables (Toei via the tokenless ODPT endpoint, JR East from its
-- station timetable pages). Coverage is partial: Tokyo Metro and the private
-- railways have no public timetable data we can read, and those stations simply
-- have no rows. A missing row means unknown, never "no late train".
-- Loaded by `pnpm import:last-train` from data/raw/last-train/last-trains.csv.
CREATE TABLE station_last_train (
  station_group_id text NOT NULL REFERENCES station_groups (station_group_id) ON DELETE CASCADE,
  operator_ja text NOT NULL,
  line_ja text NOT NULL,
  direction_ja text NOT NULL,
  schedule text NOT NULL DEFAULT 'weekday' CHECK (schedule IN ('weekday')),
  last_departure text NOT NULL CHECK (last_departure ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  last_departure_min int NOT NULL CHECK (last_departure_min BETWEEN 0 AND 1700),
  source_url text,
  fetched_on date NOT NULL,
  PRIMARY KEY (station_group_id, operator_ja, line_ja, direction_ja, schedule)
);

CREATE INDEX station_last_train_station_idx ON station_last_train (station_group_id);

COMMENT ON TABLE station_last_train IS
  'Latest weekday departure from a station by line and direction. last_departure_min counts minutes from 00:00 of the service day, so 00:31 is 1471.';
COMMENT ON COLUMN station_last_train.last_departure_min IS 'Minutes after the start of the service day; times from 00:00 to 03:59 are after midnight (+1440).';

-- Both tables are in public; grant_agent_read_access() covers the agent schema only.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchi_agent_ro') THEN
    GRANT SELECT ON line_crowding, station_last_train TO matchi_agent_ro;
  END IF;
END;
$$;
