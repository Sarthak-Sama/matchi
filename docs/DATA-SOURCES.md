# Data sources — what to verify before your first live import

Every import script was built to the **documented** format of its source and
verified against committed fixtures. None has been run against a real
download, because this machine has no MLIT / e-Stat / ODPT credentials and no
network access at build time.

The scripts are therefore correct with respect to a stated set of assumptions.
Those assumptions are written down — specifically and falsifiably — in each
script's module doc comment. **Spot-check one real file per dataset against
them before trusting any output.**

| Script                   | Source                                                                                                                                                                                          | Assumptions documented in                                              |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `pnpm import:mlit`       | MLIT (wards, stations, rail, land prices, zoning)                                                                                                                                               | `scripts/src/import-mlit.ts` and `scripts/src/import-mlit/*.ts`        |
| `pnpm import:rent`       | e-Stat 2023 Housing & Land Survey; optional REINS                                                                                                                                               | `scripts/src/import-rent/estat.ts`, `scripts/src/import-rent/reins.ts` |
| `pnpm import:osm`        | OpenStreetMap via Overpass                                                                                                                                                                      | `scripts/src/import-osm/parse.ts`                                      |
| `pnpm import:transit`    | ODPT GTFS timetables (Tokyo Metro, Toei, Rinkai, Tsukuba Express); MLIT topology estimates for JR and private lines                                                                             | `scripts/src/import-transit.ts`                                        |
| `pnpm import:localities` | [e-Stat 2020 町丁・字等 boundaries](https://www.e-stat.go.jp/gis/statmap-search?aggregateUnitForBoundary=A&datum=2000&page=1&serveyId=A002005212020&toukeiCode=00200521&toukeiYear=2020&type=2) | `scripts/src/import-localities.ts`                                     |

## Around the wards

Homes stay inside the 23 wards, but people travel to Yokohama, Omiya or Kichijoji.
`pnpm import:wider-rail` adds the stations and trains within 40 km of Tokyo Station to tables of
their own (`wider_stations`, `wider_lines`, `wider_rail_edges`), so nothing that picks where to live
can choose them. Run it again after every `import:mlit` or `import:transit`.

- **Stations and lines:** MLIT N02 (国土数値情報 鉄道データ), the same file as inside the wards, before
  `stage:mlit` cuts it: `data/staged/n02-stations.geojson`. Credit 国土交通省 国土数値情報.
- **English names:** OpenStreetMap, © OpenStreetMap contributors, ODbL, in
  `data/wider-station-names.csv`, from the Overpass query
  `nwr["railway"="station"]["name"](around:115000,35.6812,139.7671);`. Five names were added by
  hand. Stations past 40 km are kept by name only, so 鎌倉 is known to be out of reach and is not
  taken for the town of that name in Katsushika.
- **Fast and through trains:** `data/wider-rail.json`, 53 stopping patterns written by hand from
  public knowledge of the lines. Only the order of the stops is stated, never a time. None connects
  two stations inside the wards, so times there change only where a route really passes outside.
- **Times:** ODPT GTFS where a feed reaches outside; otherwise distance, a speed for each kind of
  train and a fixed cost for each stop (`PACE` in `scripts/src/import-wider-rail/network.ts`).

Checked on 2026-12-27 against the fastest ordinary route of a public route planner, arriving at
08:30 on a weekday. On the journeys the speeds were fitted to, the mean error is 2.0 minutes. On 20
others, never used for fitting, it is 3.0 minutes, and the worst is 新橋–松戸, 11.5 minutes too fast.
Hon-Kawagoe comes out 11 minutes too slow from Shinjuku. The model has no crowding, no paid
express trains and no waiting for a particular departure.

## The three assumptions most worth checking first

These were flagged in review as the ones that would do the most damage if wrong.

1. **e-Stat rent units.** The importer assumes the rent column is already
   yen per m². Real e-Stat publication tables often report _total_ rent and
   floor area in separate columns instead. A total-rent figure fails loudly
   (it breaks the ¥20,000/m² ceiling), but a **per-tsubo** figure does not —
   1 tsubo ≈ 3.3058 m², so per-tsubo values land inside the accepted range
   and would inflate every ward's rent by ~3.3× silently. Declare the unit
   explicitly with `--rent-unit=sqm|tsubo`; the unit in effect is printed in
   the run summary.

2. **MLIT land-price `use_category`.** The derive step takes the median of
   _residential_ land prices only. If the real L01 export uses a different
   field code, or a category spelling the classifier doesn't recognise, every
   station falls back to a multiplier of 1.0 — every station in a ward then
   gets identical rent and the affordability ranking loses its within-ward
   discrimination. `import:mlit` now prints how many rows classified as
   residential and warns loudly when that count is zero; `derive` warns when
   more than half of stations hit the fallback.

3. **REINS format.** Built with no real sample at all, and assumed UTF-8
   rather than Shift-JIS. A Shift-JIS file fails loudly (its own headers
   corrupt and validation aborts before any row is written), so this is safe
   to discover by running it — but expect to adjust.

## Order of operations

```bash
pnpm db:migrate
pnpm import:mlit    # wards and stations first — other imports reference them
pnpm import:localities data/localities.geojson
pnpm import:rent
pnpm import:osm
pnpm import:transit --gtfs <dir-or-zip> [--gtfs <more>]   # or --from-topology, not both
pnpm import:wider-rail --gtfs <same as above>   # destinations around the wards
pnpm derive                        # rebuild catchments, metrics, rent estimates
```

`import:rent` before `derive`: a station whose ward has no `rent_stats` row is
skipped by the rent step and reported in the summary. That is handled
gracefully — derive completes and the station is simply excluded from
`/v1/optimize` results — but you want rent coverage for every ward you care
about.

`import:transit` writes the in-memory rail graph's source data. The API builds
that graph **once at startup**, so restart the API after a transit import.

**Applying a migration to an already-populated database.** A migration that
adds new `norm_*` lifestyle columns (e.g. `0004_lifestyle_metrics.sql`) does
not populate them — those columns are NULL for every existing row until
`pnpm derive` runs. The API fails closed on any NULL `norm_*` column: a
station with even one missing normalized metric is treated as having no
lifestyle metrics at all and is excluded from `/v1/optimize` and
`/v1/neighborhoods/:id`. So on a real deploy, `pnpm db:migrate` and a full
`pnpm derive` must both complete **before** the API version that depends on
the new columns is deployed — otherwise every candidate is dropped and
`/v1/optimize` quietly returns an empty result.

## Attribution

OpenStreetMap data is © OpenStreetMap contributors and the attribution is
rendered in the UI. MLIT, e-Stat, and ODPT each carry their own terms — check
them before publishing anything derived from their data.

Ride times on Tokyo Metro, Toei, Rinkai and Tsukuba Express come from ODPT GTFS
timetables (feeds published 2026-12-08; Rinkai 2026-09-21). JR and private
lines are still estimates from MLIT N02 topology, with the speed and transfer
penalty fitted by `pnpm calibrate:transit`. Last trains for those four
operators and Yurikamome come from the ODPT API (`data/last-trains-odpt.csv`).
The footer follows ODPT's developer guideline
(https://developer.odpt.org/terms/data_basic_use_guideline.html): credit the
center, say the data is not guaranteed, show the retrieval date
(`ODPT_RETRIEVED_ON` in shared, update it after each fetch) and tell people not
to contact the operators. It also requires a contact address for the app, which
is still missing from the page, and a refresh within a week of an ODPT update
notice. The basic license forbids republishing the data itself, so the raw
feeds stay gitignored.
The command sequence is in `docs/LOCAL-DATA-SETUP.md`; the accuracy
measurement is under D1 in `docs/fixes/high-severity.md`.
