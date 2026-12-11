-- Walking-network catchments for locality amenity counts (finding D13).
-- A sample point's catchment used to be a straight 800 m circle, which counts
-- places across a river, a rail line or an expressway. derive now walks the
-- street network 800 m from each sample point and records which POIs it reaches.
-- A sample with no row here (no network downloaded, or no street within 100 m)
-- keeps the circle.

CREATE TABLE locality_sample_walk (
  locality_id text NOT NULL,
  sample_number smallint NOT NULL,
  PRIMARY KEY (locality_id, sample_number),
  FOREIGN KEY (locality_id, sample_number)
    REFERENCES locality_samples (locality_id, sample_number) ON DELETE CASCADE
);

CREATE TABLE locality_sample_walk_pois (
  locality_id text NOT NULL,
  sample_number smallint NOT NULL,
  poi_id bigint NOT NULL,
  PRIMARY KEY (locality_id, sample_number, poi_id),
  FOREIGN KEY (locality_id, sample_number)
    REFERENCES locality_sample_walk (locality_id, sample_number) ON DELETE CASCADE
);

COMMENT ON TABLE locality_sample_walk IS
  'Sample points whose amenity catchment is a walking-network catchment. Other samples use the straight circle. Written by derive/walk-catchments.';
COMMENT ON TABLE locality_sample_walk_pois IS
  'POIs reachable on foot within 800 m of a sample point along pedestrian streets (OpenStreetMap). Derived data, rebuilt by every derive.';

ALTER TABLE locality_metrics
  ADD COLUMN catchment_method text NOT NULL DEFAULT 'circle'
    CHECK (catchment_method IN ('network', 'mixed', 'circle'));

COMMENT ON COLUMN locality_metrics.catchment_method IS
  'How the amenity counts were catchment-limited: network = every sample used the 800 m walking network, circle = every sample used a straight 800 m circle, mixed = some of each.';
