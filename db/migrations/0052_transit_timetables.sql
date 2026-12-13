-- ODPT timetables replace estimated edges on the lines that have them.
--
-- first_wait_minutes lets commute-error compare with journey planners, which
-- start the clock when the first train leaves. It is 0 until the next
-- `pnpm derive`. The agent view of station_travel_times is unchanged.

ALTER TABLE station_travel_times
  ADD COLUMN first_wait_minutes double precision NOT NULL DEFAULT 0 CHECK (first_wait_minutes >= 0);

COMMENT ON COLUMN station_travel_times.first_wait_minutes IS
  'Wait for the first train, already included in minutes.';
COMMENT ON TABLE commute_reference IS
  'Station-to-station journeys read from a journey planner, weekday arrival. model_* is filled by derive --only=commute-error; model_minutes leaves out the first wait, as planners do.';
COMMENT ON COLUMN :"agent_schema".station_travel_times.minutes IS
  'Fastest rail time including first wait and the fitted transfer penalty, minutes. Modelled.';

UPDATE :"agent_schema".feature_sources
SET source = 'ODPT GTFS timetables (Tokyo Metro, Toei, Rinkai, Tsukuba Express); MLIT N02 topology estimates for other lines',
    vintage = '2026-12 / 2025',
    confidence = 'medium'
WHERE feature IN ('commute', 'connectedness');
