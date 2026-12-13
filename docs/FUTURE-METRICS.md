# Deferred metrics and why they were skipped

The scoring algorithm evaluates neighbourhoods on three foundations: commute speed,
rent, and lifestyle quality. Several metrics were considered for inclusion but
deliberately deferred to future work. Each entry below records what was proposed,
why it was set aside, and what it would take to build it — so the next person
doesn't have to rediscover the decision.

## Status (December 2026)

| Metric | Status | What built it |
|---|---|---|
| Hilliness | done | D12 (medium round 2): `locality_terrain`, migration `0036`, GSI 5 m elevation tiles, slope per locality. A fact on the area sheet, not scored. |
| Train congestion | partly | R9 (medium round 3): `line_crowding` fact, migration `0037`, MLIT 令和7年度 peak rate of the busiest section of 55 lines; 866 of 937 localities carry it. Per line, not per station, and not in the score. |
| Land-price trend | done | D20 (low round): `locality_land_trend`, migration `0050`, `pnpm import:land-trend`; change over 1, 5 and 10 years from the yearly prices on the L01 file. A fact, not scored. |
| Earthquake and liquefaction hazard | partly | D10 (high round): `locality_safety`, migration `0022`: Tokyo earthquake risk survey rank (building collapse and fire), A31a flood share, crime band, and a `safety` score term. No J-SHIS shaking intensity and no liquefaction layer. |
| Last train time | done for the ODPT operators | R9 (medium round 3): `fetch:last-train` and `import:last-train`, migration `0037`. Tokyo Metro, Toei, Rinkai, Tsukuba Express and Yurikamome now come from the ODPT API (`data/last-trains-odpt.csv`); JR East, Keio, Odakyu, Seibu and Tokyu are unchanged. The value is the latest departure from the nearest station, not yet the last train home from a hub. |
| Pedestrian routing isochrones | done | D13 (medium round 2): walking-network catchments, migration `0035`. Not an isochrone per station at derive time, but street-network walk catchments replace the 800 m circle. |
| Line diversity and direct-ride reach | partly | `line_count` is loaded from `agent.area_features` and scores as "Connectedness". No direct-ride reach (how far on one train without changing). |
| Two-sided preference weights | partly | The feature sign `either` exists (used by bars). Quietness is still one-sided (D14 proxy blend); there is no quiet-to-lively axis. |
| Catchment overlap deduplication | partly | R10 (medium round 1): `similarNearby` lists close, alike areas that are not on the shortlist. The shortlist itself does not suppress near-duplicates. |

### What to build next, ranked against the review's data findings (D1 to D12)

1. **Last train home from a hub.** The ODPT operators are covered, but the figure is the latest departure from the nearest station in any direction. The next step is a check that a person can get home from a hub (for example Shibuya after a 23:30 dinner), which needs the train timetables and a time-dependent search. A missed last train is a hard commute constraint that no score term captures. The commute is also still about 3.5 min slow on JR and private lines, which have no express services in the estimate (D1).
2. **Direct-ride reach.** The graph exists (D2), so it costs no data; it bears on D3 (transfers), where the commute errors the review found are largest.
3. **Liquefaction and shaking intensity (J-SHIS).** D10 covered rank, fire, flood and crime but the survey has no liquefaction, and ground failure is a different risk from collapse; new data, medium cost, high value for buyers of low-lying wards.
4. **Crowding per station, and in the score.** R9 shows it as a fact per line; moving it into the cost needs per-station figures and the D4 calibration, otherwise a busiest-section rate overcharges the whole ride.
5. **Two-sided weights.** D14 admits quietness is a proxy blend; a lively end needs a normalisation redesign and a UI change, not data, and its value is smaller than the commute items.
6. **Catchment deduplication.** R10 and D18 (area similarity) already tell the user about twins; suppressing them only trims a list of 3 to 5, so it is last.

## The critical distinction: computable from existing data vs. new import

Three of the nine deferred metrics are **computable today** from data already in the
database. These are high-value, low-cost wins — they need algorithm work or schema
changes, not new data sources:

- **Line diversity and direct-ride reach** — computable from existing rail graph
- **Two-sided preference weights** — data available in OSM tags already captured
- **Catchment overlap deduplication** — station distance already known

The remaining six require **new data sources or new data acquisition** and will
demand dedicated import or curation efforts:

- **Hilliness** — MLIT DEM
- **Train congestion** — MLIT 混雑率
- **Land-price trend** — multiple years of MLIT L01
- **Earthquake and liquefaction hazard** — J-SHIS
- **Last train time** — GTFS/ODPT schedules
- **Pedestrian routing isochrones** — OSM pedestrian network

## Hilliness

**Status: done.** D12, migration `0036` (slope from the GSI 5 m DEM, not the 50 m MLIT grid described below).

**Proposed:** Detect steep slopes in Tokyo's terrain using a digital elevation model
(DEM).

**Why deferred:** Requires a new MLIT data source (the 50 m gridded DEM) and a new
import pipeline: download, parse into a structured format, table schema, and a
derive step that samples elevation at each station location and computes slope
metrics. The existing `scripts/src/import-mlit/geojson.ts` importer handles only
Point, Polygon, and LineString types; a raster DEM cannot be imported this way,
and the database lacks `postgis_raster` support, so the DEM must arrive as either
point or polygon features.

**Rough cost:** New MLIT import source (parse the DEM format, restructure as
Point features); new database schema; integration into the derive pipeline.

## Train congestion

**Status: partly.** R9, `line_crowding` fact (migration `0037`); per line, not scored.

**Proposed:** Rank stations by how crowded their peak-hour trains are, via MLIT's
混雑率 (crowding rate) dataset.

**Why deferred:** This is arguably the single biggest complaint from Tokyo commuters
— a commute score that ignores peak-hour crowding is missing what people actually
hate most. However, the dataset is large (minute-by-minute crowding records for
every line) and its structure in MLIT's raw output is undocumented. The decision
to defer was not "this is not important" but rather "this is complex enough to
warrant a separate focused effort once the core algorithm is stable."

**Rough cost:** Reverse-engineer MLIT 混雑率 format; build an import pipeline to
aggregate into station-level congestion scores; integrate into derive.

## Land-price trend

**Status: done.** D20, migration `0050`. The multi-year curation described below was not needed: the current L01 file carries every point's price for 1995 to 2026.

**Proposed:** Track residential land-price direction over multiple years using the
MLIT L01 dataset (published annually).

**Why deferred:** The system already imports MLIT L01 via
`scripts/src/import-mlit/land-prices.ts`, so this needs additional _years_ of that
same dataset rather than a new source type. However, the repo currently holds only
the most recent snapshot (one level per station). Trajectory — price up or down over
3–5 years — requires downloading and curating multiple years of data, then computing
a trend. This is valuable signal (rising prices can signal gentrification or
development; falling prices signal possible neighbourhood decline), but the
implementation would double the storage footprint of land-price data without the
algorithm being ready to weight temporal signals yet.

**Rough cost:** Curate and download multiple years of MLIT L01 data; expand schema
to store yearly values; implement trend calculation in derive; add a weighting
control to the API.

## Earthquake and liquefaction hazard

**Status: partly.** D10 built rank, fire, flood and crime (migration `0022`); J-SHIS and liquefaction are still missing.

**Proposed:** Surface seismic risk — earthquake shaking intensity and liquefaction
potential — via the J-SHIS (Japan Seismic Hazard Information Station) database.

**Why deferred:** J-SHIS data is large, detailed (mesh blocks), and requires
careful interpretation. Hazard scoring is currently outside the product scope.

**Rough cost:** Access and license J-SHIS data; build import pipeline for hazard
mesh; resample to station catchment areas; integrate into derive; validation
against published hazard maps.

## Last train time

**Status: done for the ODPT operators.** Tokyo Metro, Toei, Rinkai, Tsukuba Express and Yurikamome from the ODPT API, plus the existing JR East crawl and private-line scrapers. Next: the last train home from a hub.

**Proposed:** For each station, record the departure time of the last train home
— a hard constraint on commute feasibility that affects real Tokyo commuters.

**Why deferred:** It was gated on the ODPT integration. That is in for Tokyo
Metro, Toei, Rinkai, Tsukuba Express and Yurikamome. What is left is the check
from a hub toward the person's station, which needs the train timetables and a
time-dependent search, not one latest departure per station.

**Rough cost:** Depends on GTFS/ODPT being wired in production. Once available,
parse and aggregate departure times; add to station schema; expose in API.

## Line diversity and direct-ride reach

**Status: partly.** Line count scores as Connectedness; direct-ride reach is missing.

**Proposed:** For each station, count how many distinct lines serve it and how far
you can travel on a single train without changing (e.g., 20 km on the Yamanote,
10 km to a major transfer hub).

**Why deferred:** This is computable today from the existing rail graph stored in
the database. No new data source is required. It was deferred because the current
iteration prioritises simple commute metrics (time to destination), and the
algorithm is not yet ready to weight multi-line reach against single-line speed.
This is a high-value, low-cost win for a future sprint.

**Rough cost:** Implement graph traversal on the existing rail network; compute
line-count and direct-reach metrics during derive; add to station schema.

## Two-sided preference weights

**Status: partly.** Feature sign `either` exists (bars); no quiet-to-lively axis.

**Proposed:** Instead of a single "quietness" axis (currently one of nine), offer
a spectrum: quiet ↔ lively. Users who want lively, walkable neighbourhoods could
select the opposite end.

**Why deferred:** The current system computes quietness as an absence (low
traffic, low ambient noise) but does not capture what makes a place _lively_
(density of bars, restaurants, cultural venues — proxy signals from OSM). The
OSM importer already captures the tags needed for lively-ness signals. However,
implementing a true two-ended axis requires rethinking the normalisation — both
endpoints (quiet and lively) should map to score 100, and the midpoint to score
0 — which conflicts with the current min-max framework. **No new data source is
required — this is a UI and algorithm refactor.**

**Rough cost:** Redesign normalisation for two-sided axes; add new OSM tag queries
for "lively" signals; refactor scoring to handle opposing preferences; test the
new preference UI.

## Catchment overlap deduplication

**Status: partly.** R10 `similarNearby`; no suppression in the shortlist.

**Proposed:** When two stations are within 900 m of each other (so their 800 m
catchment circles overlap significantly), merge or suppress the near-duplicate
recommendations they generate, since they describe essentially the same streets.

**Why deferred:** The current `/v1/optimize` returns ranked stations, each with
walk time and catchment amenities. When stations are close, the top results are
near-duplicates — which is honest (the user _can_ reach both) but unhelpful (both
describe the same few blocks). A dedup pass would suppress the second-ranked
station if the first ranked is within 900 m, or allow the user to filter "show me
distinct neighbourhoods only" as a preference. **No new data source is required —
station positions are already known; this is a UX and ranking-engine improvement.**

**Rough cost:** Add dedup logic to the ranking engine; add a preference flag; test
with the seeded database to ensure results remain meaningful.

## Pedestrian routing isochrones

**Status: done.** D13, migration `0035`, walking-network catchments.

**Proposed:** Replace the 800 m radius circle with actual walking time isochrones
using a pedestrian routing engine, to account for barriers (rivers, highways) and
street network detours.

**Why deferred:** The current system uses a fixed 800 m straight-line radius as a
proxy for walkable distance, which is simple and fast. True isochrones require
a pedestrian road network (computable from OSM, but not currently imported) and a
routing algorithm. The gain — more accurate walk accessibility — is real, but the
cost in import complexity, storage, and query time is substantial. This is best
tackled as a dedicated infrastructure upgrade.

**Rough cost:** Import OSM pedestrian ways and barriers; build or integrate a
routing engine; compute isochrones for every station at derive time (expensive);
restructure catchment query from radius-based to isochrone-based.
