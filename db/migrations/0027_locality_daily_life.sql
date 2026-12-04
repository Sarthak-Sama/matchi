-- Daily-life counts (plan D11) and late-night coverage (plan D13) per locality.
-- The counts are medians over the locality's nine sample points, like the
-- other amenity counts. The view is extended by a later migration.

ALTER TABLE locality_metrics
  ADD COLUMN daycare_count integer,
  ADD COLUMN school_primary_count integer,
  ADD COLUMN school_secondary_count integer,
  ADD COLUMN hospital_count integer,
  ADD COLUMN library_count integer,
  ADD COLUMN gym_count integer,
  ADD COLUMN late_night_coverage real CHECK (late_night_coverage BETWEEN 0 AND 1);

-- Where few venues have tagged hours the count is not a measurement, so derive
-- writes null instead of an undercount.
ALTER TABLE locality_metrics ALTER COLUMN late_night_count DROP NOT NULL;
ALTER TABLE locality_metrics ALTER COLUMN late_night_count DROP DEFAULT;

COMMENT ON COLUMN locality_metrics.daycare_count IS
  'Kindergartens and childcare centres within 800 m: median over the nine sample points. Source: OpenStreetMap.';
COMMENT ON COLUMN locality_metrics.school_primary_count IS
  'Primary schools within 800 m (ISCED level 1 or a name containing 小学校): median over the sample points. Source: OpenStreetMap.';
COMMENT ON COLUMN locality_metrics.school_secondary_count IS
  'Lower and upper secondary schools within 800 m (ISCED level 2 or 3, or 中学校 / 高等学校 in the name): median over the sample points. Source: OpenStreetMap.';
COMMENT ON COLUMN locality_metrics.hospital_count IS
  'Hospitals within 800 m: median over the sample points. Clinics and pharmacies are counted in health_count, not here. Source: OpenStreetMap.';
COMMENT ON COLUMN locality_metrics.library_count IS
  'Libraries within 800 m: median over the sample points. Source: OpenStreetMap.';
COMMENT ON COLUMN locality_metrics.gym_count IS
  'Fitness and sports centres within 800 m: median over the sample points. Source: OpenStreetMap.';
COMMENT ON COLUMN locality_metrics.late_night_coverage IS
  'Share of restaurants and bars within 800 m that carry an opening_hours tag, 0 to 1: median over the sample points. Null when the catchment has none.';
COMMENT ON COLUMN locality_metrics.late_night_count IS
  'Restaurants, cafes and bars within 800 m open until 23:00 or later. Null when late_night_coverage is under 0.2 or fewer than 5 restaurants and bars are nearby, because tagged hours are too sparse to count.';
