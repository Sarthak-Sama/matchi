# quiet-labels.csv

Labels for `pnpm validate:quietness --labels data/quiet-labels.csv` (finding D14).
`label` runs from 1 (loud) to 5 (quiet).

**These are not human labels and not measurements.** Every row has `source=model-judgement`:
a language model rated each locality from general knowledge of Tokyo (nightlife and transport
hubs and trunk-road areas low; low-rise residential, park and villa areas high). The model did
not look at `residential_zoning_share`, `road_rail_exposure_share`, `bar_count` or
`quietness_raw` before labelling, but its knowledge of an area can still correlate with them.
The result is a plausibility check, not a validation. Replace it with measured or
human labels when available.

`db_laeq` is empty on purpose: no usable open dataset of general-area (non-roadside)
environmental noise at points in the 23 wards was found (checked 2026-12-05: the Tokyo
Metropolitan Government and ward open data publish road-traffic, railway and aircraft noise
only, and those are roadside or line-source measurements tied to the road/rail feature, so
using them would be circular). If a measured set is found, fill `db_laeq`, set
`source=<dataset url>`, and derive `label` from quantiles of the dB values.
