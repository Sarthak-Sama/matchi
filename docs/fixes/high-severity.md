# High-severity findings

The architecture review ('Matchi agent: architecture and harness review') found high-severity problems in five areas. Data: commute times were geometric guesses on a broken rail graph, rent came from 23 ward values, there was no hazard data, and uninhabited areas could be recommended. Engine: the belief collapsed, questions were chosen by a heuristic, and the stop rule and P(best) were uncalibrated. Harness: sessions were last-write-wins, grounding ignored which area a number belonged to, there was no observability, and abuse limits were weak. Evaluation: no CI, a circular simulation, and a noisy persona pass rate. UX: the chat lost turns, errors were opaque, and there was no resume, sources or map.

All of it was worked on branch `feat/high-severity-fixes`. The plan (the spec) is at `/Users/yato_sar/.claude/plans/creaate-a-plan-to-enchanted-map-of-2716b165-ed3e-4700-8ed0-bcb42edec89f.md`. Each entry states the commit its status is as of. "Follow-up" means `9248d2b` (wave 1) and the commit after it (waves 2–3); see the follow-up section below.

**How the 35 are counted.** The plan's counting is authoritative: one entry per plan item. `R2+R3` is one entry. `H2` and `E11` are one plan section ("H2 + E11") but appear as two entries (E11 under Evaluation, where the persona run enforces it). `H4` and `E12` share one table and are two entries. Foundations 3, Data 9, Engine 5, Harness 4, UX 7, Evaluation 7.

**Status tally:** 28 fixed, 3 fixed — needs deploy step (E1, H5, H6), 1 partly fixed (D3), 3 blocked on input — code complete (D1, D4, D8).

## Follow-up round (2026-12-03)

The first round (up to `54006d7`) left seven items in progress. The follow-up (`9248d2b` and the commit after it) closed them. No engine change was needed for early stopping.

- **R4:** contradictions are now flagged (surprise judged without the lapse floor). `contradictor` 5/5.
- **R2+R3:** the early-stopping worry was not a defect. The q=3 and q=6 figures from round one were rows of the stop-rule run with regret carried forward. Forced runs show the stop rule loses little.
- **D6:** a refused anchor no longer stays in the stored profile. `out_of_coverage` 3/3.
- **E11:** the grounding-retry call no longer leaks tool markup, so a good reply is not replaced by the fallback.
- **E8:** the shortlist carries commute minutes for every anchor, so a cap on a second anchor can be checked. `two_commutes` 3/3.
- **D1:** `import:transit --gtfs` is repeatable, so Metro and Toei can both be imported. (Later imported for real; see D1.)
- **D2:** the line-id rule is defined once.
- **E10:** the persona runner waits and retries on a per-minute 429. `long_conversation` 3/3.
- Personas, 12-persona run (`--repeat 3`, local API): student 3/3, school_late_shift 2/3, two_commutes 3/3, like_shimokitazawa 2/3, contradictor 2/3, out_of_coverage 3/3, impossible_limits 3/3, ja_student 3/3, ja_commuter 3/3, ja_like_area 3/3, mixed_language 3/3, long_conversation 3/3. That is 33 of 36 runs, against 29 of 36 before, taken before the last two fixes (the `contradictor` wording and H2a).
- Targeted `--repeat 5` re-runs: `contradictor` 5/5 (95% interval 57–100%) after the wording fix; `school_late_shift` 5/5 (57–100%), so its 2/3 was model variance (the model once stored both anchors as peak); `like_shimokitazawa` 5/5 after H2a; `ja_like_area` 5/5. Every persona passes its latest run set.
- H2a (area lookup by station-named neighbourhood) was found during verification; see "Found during verification".
- Full test suite: 18 failed, 807 passed, 28 skipped. The same 18 local-fixture failures occur on main.

| ID | Title | Status | Commit |
| --- | --- | --- | --- |
| E1 | CI and nightly workflows | fixed — needs deploy step | d32b24a, b0d02dc |
| H4 | Turn telemetry | fixed | d32b24a |
| E12 | Feedback events and "I'd live here" | fixed | d32b24a, 25e585e |
| D1 | Timetables for Metro, Toei, Rinkai and Tsukuba Express | fixed (measured 2026-12-13) | e810140, follow-up, ODPT import commits |
| D2 | Rail graph from line membership | fixed | e810140, 54006d7, follow-up |
| D3 | Walking transfers and routing | partly fixed — waiting on D4 calibration | e810140 |
| D4 | Calibration the engine reads | fixed (measured 2026-12-13) | e810140, d667149 |
| D5 | Uninhabited areas | fixed | e810140, d667149 |
| D6 | Honest coverage edges | fixed | e810140, follow-up, review fix |
| D7 | One rent model, clamp and spread | fixed | e810140, d667149 |
| D8 | Market-level rent | blocked on input — code complete | e810140, 54006d7 |
| D10 | Safety data and feature | fixed | e810140, d667149, 25e585e |
| R1 | Belief rejuvenation | fixed | e29f8cd |
| R2+R3 | Value of information and stopping | fixed | e29f8cd, 54006d7 |
| R4 | Choice noise by source | fixed | d667149, b0d02dc, follow-up |
| R5 | One candidate set for every number | fixed | d667149 |
| E8 | Per-anchor commute caps | fixed | d667149, follow-up |
| H1 | Session lease and CAS | fixed | e884fd0, 54006d7 |
| H2 | Area-aware grounding | fixed | e884fd0, 54006d7 |
| H5 | Daily limits that hold on serverless | fixed — needs deploy step | e884fd0 |
| H6 | Read-only database role for query_areas | fixed — needs deploy step | e884fd0, 54006d7 |
| UX1 | Timeline that keeps its turns | fixed | 25e585e |
| UX2 | Typed errors | fixed | 25e585e |
| UX3 | Progress, Stop, cards first | fixed | 25e585e |
| UX4 | Resume and share | fixed | 25e585e |
| UX5 | Honest numbers and sources | fixed | 25e585e, 432ed24 |
| UX6 | Map and next steps | fixed | 25e585e |
| UX7 | Truthful grounding display | fixed | 25e585e |
| E2 | Non-circular hidden users | fixed | b0d02dc |
| E3 | Form baseline, seeds, intervals | fixed | b0d02dc |
| E5 | Calibration table and ECE gate | fixed | b0d02dc |
| E6 | Persona pass rate with intervals | fixed | b0d02dc |
| E7 | Checks that can say n/a | fixed | b0d02dc |
| E10 | Realistic personas | fixed | b0d02dc, follow-up |
| E11 | Grounding and markup in every run | fixed | b0d02dc, follow-up |

## Measured results (round report)

- Nakano to Shinjuku: 14.7 min peak, 0 transfers, against a 5–7 min target. The Chūō rapid service is not separated from locals in the source data, and per-line calibration needs the commute CSV.
- Reference MAE: not measurable without `data/commute-reference.csv`.
- Agent vs form regret, yen per month (95% CI, 5 seeds x 3 anchors):

| Data | Agent q=0 | Agent q=3 | Agent q=6 | Form |
| --- | --- | --- | --- | --- |
| Synthetic | 3,683 [3,379–4,029] | 2,305 [2,076–2,568] | 2,246 [2,023–2,487] | 18,325 [17,466–19,211] |
| Real local data | 12,873 [12,064–13,574] | 9,795 [9,262–10,290] | 9,745 [9,218–10,238] | 23,832 [23,054–24,656] |

The q=3 and q=6 rows are the stop-rule run with regret carried forward after each stop, not forced runs. See R2+R3 for the forced runs.

- ECE of pBest: 0.025 synthetic, 0.035 real. The CI baseline gate passes.
- Personas, first round (`--repeat 3`, local API): 10 of 12 pass 3/3 or 2/3. Zero markup leaks. Final grounding passed. `contradictor` 0/3, `out_of_coverage` 1/3, `long_conversation` 2/3. Results after the follow-up are in the follow-up section.

## Inputs still needed

`ODPT_ACCESS_TOKEN`; `data/commute-reference.csv`; `data/rent-reference.csv`. With the token (run `import:mlit` first, restart the API after), the ODPT steps are in `docs/LOCAL-DATA-SETUP.md`: `fetch:gtfs`, `import:transit` with all four `--gtfs` zips, `calibrate:transit`, `import:transit` again. On deploy: `TRUST_PROXY=true`; `AGENT_DB_PASSWORD`, then `pnpm db:agent-role`, then `AGENT_DATABASE_URL`; `AGENT_PROD_URL`; the `STAGING_API_URL` secret.

---

## Foundations

### E1 — CI and nightly workflows
**Status:** fixed — needs deploy step (as of commit 54006d7; built in d32b24a, gate added in b0d02dc)
**Problem:** The repo had no CI. Typecheck, lint, tests and the simulation ran only when someone remembered, so regressions in engine quality could land silently.
**Approach:**
- `.github/workflows/ci.yml`: `postgis/postgis:16` service, `DATABASE_URL` ending in `_test` (required by `vitest.setup.database-guard.ts`), then install, build `@tokyo/shared`, typecheck, lint, `db:migrate`, `test`, and `eval:sim --check-baseline`.
- `.github/workflows/nightly.yml`: runs `eval:personas --repeat 5` against `STAGING_API_URL` and uploads `scripts/src/eval/out/`.
- Root scripts `eval:sim` and `eval:personas` in `package.json`.
- `scripts/src/eval/baseline.json` holds the committed baseline for the gate (see E5).
**Why this approach:** The gate compares mean regret at q=6 against a committed baseline (x 1.1) instead of a fixed number, so it catches regressions but does not need retuning when data changes. Personas run nightly, not per push, because they spend model budget and are noisy. The nightly job never passes `--allow-prod` (see E6).
**Verification:** The baseline gate passes locally.
**Open items:** Deploy step: the workflows run only once the branch is pushed to GitHub. The shared-build step before typecheck was added beyond the plan.

### H4 — Turn telemetry
**Status:** fixed (as of commit 54006d7; built in d32b24a)
**Problem:** A turn left no trace: no token counts, no timings, no record of whether grounding failed or the fallback reply was used. Nothing could be measured or debugged after the fact.
**Approach:**
- Migration `db/migrations/0020_agent_events.sql`: `agent_events(id, session_id, kind, payload jsonb, created_at)` indexed on `(kind, created_at)`. `session_id` is not a foreign key, so events outlive the 7-day session cleanup. The model role is explicitly denied access.
- `api/src/agent/model-client.ts`: sends `stream_options.include_usage` and `max_tokens`, returns `{text, toolCalls, usage, finishReason, ms}`.
- `api/src/agent/loop.ts`: builds one `TurnRecord` per turn (trace id = request id, per-model-call latency/tokens/finish reason, per-tool name/ok/ms, first-pass and final grounding, fallback used, markup leaked, outcome).
- `api/src/routes/agent.ts` writes it in `finally` as an `agent_events` row of kind `turn` and as one `request.log.info` line.
**Why this approach:** One table serves observability and feedback (see E12), so there is one schema to query and no new service. Writing in `finally` means failed and aborted turns are recorded too.
**Verification:** Browser run: a `turn` row appears per turn with tokens, timings and grounding.

**Later change (low round):** the turn record's `outcome` carries the typed error codes (H18), and it has `costYen` when prices are configured (H19).
### E12 — Feedback events and "I'd live here"
**Status:** fixed (as of commit 54006d7; built in d32b24a and 25e585e)
**Problem:** There was no ground-truth signal for whether a recommendation was any good. Without a chosen-area label, offline evaluation could only use the engine's own opinion.
**Approach:**
- `POST /v1/agent/events` in `api/src/routes/agent-events.ts`: batches of at most 50 items, kinds `impression | open | like | dislike | map_click | listing_click | share | chosen`, payload capped at 1,000 characters, 60 requests a minute. Accepts the `text/plain` body that `navigator.sendBeacon` sends.
- `web/app/agent/lib/telemetry.ts` queues events and flushes on idle or page hide; `lib/areaEvents.ts` is the area-level helper.
- `AreaSheet.tsx`: an "I'd live here" button sends `chosen`.
**Why this approach:** `chosen` is the one label that does not come from the model, so it is what later evaluation can trust. `sendBeacon` is used because a closing page cannot wait for a CORS preflight.
**Verification:** Browser-checked, including the "I'd live here" action.

## Data

### D1 — Timetables for Tokyo Metro, Toei, Rinkai and Tsukuba Express
**Status:** fixed (2026-12-13). Built in e810140 and the follow-up; the four ODPT feeds were imported and measured on 2026-12-13.
**Problem:** Subway times were estimated from distance and a mode speed. Real timetables give true peak and off-peak ride times and headway-based waits. Metro and Toei ship as separate feeds, but `import:transit` took one. Ride-edge deletes are scoped by source, so importing the second feed would delete the first feed's edges. `--gtfs` runs also never ran the topology fallback, and stop ids could collide across feeds.
**Approach:**
- `scripts/src/fetch-gtfs.ts` (`pnpm fetch:gtfs`) downloads the ODPT feeds (Tokyo Metro, Toei, Rinkai, Tsukuba Express) into `data/raw/gtfs/`. The feed URLs sit under `feeds` in `data/catalog.json`, apart from the pinned `datasets`. It needs `ODPT_ACCESS_TOKEN`, and never prints the keyed URL.
- The topology fallback (D2) skips any line that already has `source='gtfs'` ride edges, so lines are not duplicated.
- `scripts/src/import-transit.ts`: `--gtfs` is repeatable. Each feed is planned separately (`planGtfsFeed`, 20% unmatched-station limit per feed, warnings prefixed `[feed]`). Stored station refs are namespaced `<feedname>:<stopId>`. All feeds' edges go through one `replaceRideEdgesOfSource` call (one delete), and the topology fallback then fills uncovered lines in the same transaction.
**Why this approach:** GTFS is the only source with real timetables and it is free. A hybrid was chosen with the user: GTFS for Metro and Toei, a repaired topology for JR and private lines (no open timetable), and calibration against references (D4). One delete across all feeds avoids cross-feed deletes, and namespaced refs are the only ids that outlive a feed's plan.
**Verification:** `parseArgs` cases, and a database integration test with two generated feeds whose stop ids collide. Then the real feeds (published 2026-12-08; Rinkai 2026-09-21), imported in one run with `--gtfs` for all four zips.

Measured on 2026-12-13 against 43 weekday journeys arriving 08:30, read from Yahoo! 乗換案内 (fastest of the first three routes, no paid express). The model time leaves out the first platform wait, because planners leave it out too (migration 0052 adds `station_travel_times.first_wait_minutes`). Mean absolute error in minutes:

| Group   | Journeys | Before (estimates only) | After (timetables, fitted speed and penalty) |
| ------- | -------- | ----------------------- | -------------------------------------------- |
| Subway  | 14       | 9.75                    | 0.65                                         |
| JR      | 10       | 12.04                   | 4.21                                         |
| Private | 9        | 8.44                    | 3.32                                         |
| Mixed   | 10       | 19.77                   | 4.10                                         |
| All     | 43       | 12.34                   | 2.84                                         |

The commuter-rail speed (56 km/h, the top of its range) and the transfer penalty (2 min, the floor: a change is never instant) were fitted by `calibrate:transit` on these same 43 journeys, so the JR, private and mixed figures are in-sample. The subway figure comes from timetables, not from the fit. The estimated lines have no express services, so JR and private journeys still read about 3 min slow. Trains that run fewer than 5 times in the 2.5-hour peak (Romancecar, S-TRAIN, TH Liner) are left out, since they need a reserved seat. None of the subway journeys includes a change of train, so same-station changes are untested. `data/commute-reference.csv` is gitignored and stays local.
**Open items:** JR and private lines still have no timetable (only estimates). Tama Monorail was dropped: it is outside the 23-ward coverage. The fit is in-sample; a held-out set of journeys would show how much of the JR, private and mixed figures is real. Refs from earlier single-feed runs (no prefix) are re-matched by name and distance, and the old rows remain unused. The command sequence is in `docs/LOCAL-DATA-SETUP.md`.

### D2 — Rail graph from line membership
**Status:** fixed (as of the follow-up commit after 9248d2b; built in e810140, 54006d7 and the follow-up)
**Problem:** Edges for JR and private lines were chained by snapping stations to merged line geometry. Fragmented geometry, branches and parallel lines produced wrong links. Intermediate-station dwell was lost (`ZERO_INTERMEDIATE_STATIONS`), the Yamanote ring was not closed, and Shinkansen edges existed.
**Approach:**
- Migration `0023_station_line_members.sql` and `scripts/src/import-mlit/stations.ts`: persist which line each station serves, from the N02 `N02_003`/`N02_004` fields, in `station_line_members`.
- `scripts/src/import-transit/fallback-topology.ts`: per line, a minimum spanning tree (Prim, haversine distance) over member stations only. Edge minutes = `distance x 1.15 detour / mode speed + dwell`, with dwell added per edge since every edge is one hop.
- `data/rail-topology-overrides.json`: `loops` closes a ring (Yamanote); `ordered` gives an explicit station order (Yamanote, Oedo "6" shape).
- `scripts/src/stage-mlit/rail-mode.ts`: Shinkansen (`N02_002 === "1"`) returns no mode, so it is dropped.
- Import warnings for any edge over 3 km and any station of degree 3 or more that no override covers.
- `scripts/src/import-mlit/rail-lines.ts` exports `railLineIdFor(operator, nameJa)`, used by both the rail-lines and stations importers. Behaviour is unchanged, including the `LINE_ID_KEYS` override.
**Why this approach:** Real rail lines are close to trees, so an MST handles fragmented geometry and branches, and it cannot attach a parallel line's stations because only members take part. About 30 lines of TypeScript, no geometry fitting. Replaces the `ST_LineMerge` and `row_number()` chaining, which was the source of the bug. The id rule has one definition, so the two importers cannot disagree and silently drop fallback edges.
**Verification:** `data:validate` gained checks that the Yamanote is a closed ring (every station degree 2) and that there are no Shinkansen edges. `fallback-topology.test.ts` covers the ring closing with the MST plus the `loops` override. Both checks pass.

### D3 — Walking transfers and routing
**Status:** partly fixed — waiting on D4 calibration (built in e810140; status corrected after review)
**Problem:** Transfers existed only between station groups within the 300 m merge radius, with zero walking time. Neighbouring stations such as Tokyo and Otemachi did not connect, and a transfer cost no walk.
**Approach:**
- `scripts/src/import-transit/transfer-edges.ts`: walking transfers up to 700 m, with minutes `ceil(d x 1.3 / 80)` stored in `peak_travel_minutes` on the transfer edge.
- `shared/src/domain/transit/dijkstra.ts`: the transfer penalty becomes a parameter (default unchanged), so calibration (D4) can fit it.
**Why this approach:** The dijkstra code already adds `travel + penalty` on a transfer edge, so putting the walk in the edge needs no routing change. Express vs local on JR is left to calibration; subway express is handled by GTFS. Deferred (not high severity): last train and street-network walking.
**Verification:** Nakano to Shinjuku measures 14.7 min peak, 0 transfers, against a 5–7 min target. The Chūō rapid is not separated from locals in the source data.
**Open items:** Walking transfers and the transfer penalty are done; travel times are not yet right. Nakano to Shinjuku is still 2 to 3 times the target, so D3 does not meet the golden-journey gate. The gap closes only with per-line calibration, which needs the commute CSV (D4).

### D4 — Calibration the engine reads
**Status:** fixed (2026-12-13). Built in e810140 and d667149; fitted on 43 journeys on 2026-12-13.
**Problem:** The engine assumed commute error of `max(3, 0.15 t)` minutes regardless of how reliable the path was, and nothing compared the model to real journeys. `pnpm import:commute-reference` was referenced by migration 0018 but did not exist.
**Approach:**
- `scripts/src/import-commute-reference.ts`: loads `data/commute-reference.csv` (header `origin_name_ja,destination_name_ja,arrival_time,reference_minutes,reference_transfers,line_note,source_note,collected_on`).
- `scripts/src/calibrate-transit.ts` (`pnpm calibrate:transit`): grid-searches per-mode speed and the transfer penalty to minimise median absolute error, writes `transit_params` (migration `0024_transit_params.sql`). The topology import reads speeds from it when present.
- `api/src/agent/feature-store.ts` loads `agent.commute_error_model` into `ModelParams.commuteError`; `shared/src/engine/recommend.ts` uses `p90_abs_error_minutes / 1.645` as the travel sigma, with the old constant only as fallback.
- `scripts/src/data-validate.ts`: golden reference MAE at most 4 min and error-model rows exist. Both are skipped with a warning while `commute_reference` is empty.
**Why this approach:** The engine's uncertainty should be the measured error of the model, by confidence level. A constant hid both overconfidence on weak paths and caution on good ones.
**Verification:** With the CSV loaded (43 journeys), the reference MAE is 2.84 min, under the 4 min limit. The table is under D1. The fit is in-sample.
**Open items:** `data/commute-reference.csv` is gitignored and stays local. A held-out set of journeys is still missing.

### D5 — Uninhabited areas
**Status:** fixed (as of commit 54006d7; built in e810140, d667149)
**Problem:** Offices, parks and port land could be recommended as places to live.
**Approach:**
- `population` added to the `feature-store.ts` query and `AreaFeatures`.
- `dataGap()` in `shared/src/engine/features.ts` returns a new `uninhabited` reason for `population < 100` (`MIN_POPULATION`), counted in `excluded` so the UI can say so. Unknown population is not excluded.
**Why this approach:** One threshold at the point where every other data gap is already handled, so the exclusion count reaches the UI for free.
**Verification:** 53 localities with population under 100 are excluded.
**Medium round note:** R9 imputes null lifestyle features with ward medians, so `nullLifestyle` no longer excludes an area (328 localities on local data); only missing access data still excludes. See `medium-severity.md` R9.

### D6 — Honest coverage edges
**Status:** fixed (as of the follow-up commit after 9248d2b; built in e810140 and the follow-up)
**Problem:** Localities with no station within the normal radius were dropped (10 of 937), and an anchor far outside the 23 wards (Yokohama) was accepted whenever trains reached it. A refused anchor also stayed in the stored profile: `set_profile` refused the Yokohama anchor and the tool result showed `anchors: []`, but the engine kept the raw profile, so `snapshot().profile` (what the UI shows and what is persisted) still held it. The anchor-time and refusal-merge logic was duplicated in `tools.ts` and `routes/agent-direct.ts`.
**Approach:**
- `scripts/src/derive/localities.ts`: a second pass at 2,500 m for localities with no station, so they keep honest long walks and get `access_confidence='low'`.
- `api/src/agent/anchor-times.ts`: an anchor more than 3 km outside the ward union is refused with reason `outside_coverage` (`ST_DWithin` against `wards`).
- `api/src/agent/profile.ts` `applyProfile`: computes anchor times, drops refused anchors before `engine.setProfile`, stores the times, and returns the result with the real refusal reasons merged. `tools.ts` and `agent-direct.ts` both call it. The engine is unchanged.
**Why this approach:** The decision with the user was honest edges now; expanding past the 23 wards is a separate project. Refusing is better than a time that looks precise but sits on no data. A refused anchor is not part of the person's profile, so the engine should never see it; fixing at the input fixes display and storage and removes the `no_times` de-duplication.
- Review fix: `profile.commuteCap` belongs to the first anchor. When that anchor was refused, the next one moved up and inherited the cap, so a firm limit meant for Yokohama was applied to a partner's Shinagawa commute. `withAnchors` in `shared/src/engine/features.ts` now drops `commuteCap` along with a refused first anchor. The API (`profile.ts`) and the engine's own `no_times` refusal both use it.

**Verification:** 936 of 937 localities now have a station (was 927). Far anchors are refused `outside_coverage`. One test in `tools.test.ts` and one in `agent-direct.test.ts`. The cap fix has a test in `tools.test.ts` and one in `recommend.test.ts`. The `out_of_coverage` persona passes 3/3 (was 1/3).

### D7 — One rent model, one clamp, honest spread
**Status:** fixed (as of commit 54006d7; built in e810140, d667149)
**Problem:** Two rent paths used different clamps (0.7–1.4 in the engine, 0.85–1.15 stored). Rent was linear in floor area, which understates small units. Rent noise was a flat 8–12%.
**Approach:**
- `ModelParams.rentClamp`, read from `rent_local_multiplier_min/max` in `model_params`; the engine constant `RENT_CLAMP` is replaced by a fallback of the same values.
- `scripts/src/import-estat-detail.ts` (`pnpm import:estat-detail`) loads the e-Stat rent bands and size curve.
- `shared/src/engine/features.ts`: rent is multiplied by the size curve's `relative_to_all` for the layout's tatami class (`sizeFactor`). Rent sigma is a 0.08 or 0.12 base (by distance to a land-price point) scaled by the ward's spread relative to the typical ward.
**Why this approach:** The size curve fixes the linear-in-area bias with published data. The plan's raw formula, `ln(IQR ratio) / 1.349`, mixes unit sizes (which the size curve already models) and gave sigma near 0.5, which flattened every ranking, so the spread only scales the base. See Deviations.
**Verification:** No dedicated unit test at 54006d7. The effect shows in the `eval:sim` real-data run.
**Open items:** The two smallest size classes have no published value; they use the nearest known class.
**Medium round note:** R18 puts `/find` and the engine on one formula (`modelledRentYen`) and one clamp source; D9 shrinks the land multiplier to 1 between 300 m and 1.5 km from the nearest price point, and to 1 on a ward fallback; R6 correlates rent noise within a ward. See `medium-severity.md` R18, D9, R6.

### D8 — Market-level rent
**Status:** blocked on input — code complete (as of the follow-up commit after 9248d2b; built in e810140, fixed in 54006d7)
**Problem:** Survey rent describes the whole rented stock, not what a new tenant pays.
**Approach:**
- Migration `0021_rent_market.sql`: `rent_stats.market_factor`, `market_refs`, and a `rent_reference` table.
- `scripts/src/import-rent-reference.ts`: loads `data/rent-reference.csv` (`ward_code,layout,median_rent_yen,source_note,collected_on`), fits one factor per ward as the median of `(reference - fee) / (per-sqm part)` across layouts, clamped to 0.8–1.6. Wards with no references get the median of fitted wards.
- `scripts/src/derive/localities.ts` multiplies the factor into per-sqm rent. The rent label reads "modelled from survey, adjusted to listings (n refs)".
**Why this approach:** One factor per ward is the most that about 69 hand-collected rows can support. The fit uses the engine's own modelled rent, size factor included; the first version did not, and double-counted the small-unit premium (see Review fixes).
**Verification:** No test or data run yet; the CSV does not exist.
**Open items:** Needs `data/rent-reference.csv`. Until it is loaded every factor is 1.
**Medium round note:** The reference is now loaded from HOME'S (`data/rent-reference.csv`, 161 rows), the clamp is widened to 0.8–2.5, and the factor now excludes the fee from the part it scales; see `medium-severity.md` R19.

### D10 — Safety data and feature
**Status:** fixed (as of commit 54006d7; built in e810140, d667149, 25e585e)
**Problem:** The agent had no hazard or crime data, so it could not weigh earthquake, flood or crime.
**Approach:**
- Migration `0022_safety.sql`: `locality_safety(quake_rank, fire_rank, flood_share, crime_per_1k, sources)` and `agent.area_features` re-created with those columns, `safety_score`, population and the nearest station.
- `scripts/src/import-safety.ts` (`pnpm import:safety`): Tokyo earthquake risk survey (9th round), MLIT A31a flood (depth rank 2 or more, as a share of locality area), MPD crime per 1,000 residents. Join by ward plus normalised locality name; unmatched rows are logged, never guessed. Sources listed in `data/catalog.json`.
- `safety` appended to the feature list in `shared/src/engine/types.ts`, with a modest archetype prior and its own random stream so earlier draws of a seed do not change. A null safety score takes the median over areas instead of excluding the area.
- Cards show quake rank, flood share and a crime band (terciles, never the raw rate) as chips.
- Stale A31a line removed from `docs/REAL-DATA-PIPELINE.md`; a Safety data section added.
**Why this approach:** The user can raise or lower the weight ("safety matters a lot") like any other feature. Appending keeps old sessions reproducible. Crime is shown as a band because the raw rate is inflated in business districts.
**Verification:** Match rates: earthquake 98%, flood 100%, crime 95%.

## Engine

### R1 — Belief rejuvenation
**Status:** fixed (as of commit 54006d7; built in e29f8cd)
**Problem:** After a few answers the weights collapsed onto a handful of samples. The belief had effectively one or two particles and the numbers looked sure when they were not.
**Approach:**
- `shared/src/engine/belief.ts` `rejuvenate()`: when ESS < n/4, systematic resampling (seeded by seed and log length), then two batched Metropolis-Hastings steps. The walk is Gaussian in log space (identity for `bars`, archetype fixed), step 0.3 x the weighted SD, with the Jacobian in the acceptance ratio.
- Called only on the main replay path in `shared/src/engine/index.ts`, never in the conflict loop.
- `belief.rejuvenated` and `essBeforeMove` are set. Confidence and the stop rule read the pre-move ESS, because after the move the weights are uniform and ESS would always read n.
**Why this approach:** It targets the true posterior and needs no per-particle refactor. `replay()` stays untouched, so the conflict loop and plain replays are unchanged.
**Verification:** `belief.test.ts`: rejuvenation raises ESS and is deterministic for a seed and log. A reviewer cross-checked the maths against a reference posterior.
**Medium round note:** R7/R8 change the prior (affluence, appetite, spike-and-slab, sign flips); `logPriorDensity` is now the joint mixture density and is KS-checked against `samplePrior`. See `medium-severity.md` R7.

### R2+R3 — Value of information and stopping
**Status:** fixed (as of the follow-up commit after 9248d2b; built in e29f8cd, stop rule fixed in 54006d7; early stopping investigated in the follow-up, no change needed)
**Problem:** The next question was a heuristic (the pair closest to 50/50), the `evoiYen` field was never set, `minEvoiShare` was unused, and a `minQuestions` hack stood in for a real stop rule. `questionsAsked` was a counter that edits double-counted and removals never decremented.
**Approach:**
- `shared/src/engine/recommend.ts` `bestQuestion()`: candidates are pairs among the top 6 by pBest (skipping pairs already in the log as `prefer_area`) plus one `time_tradeoff` probe priced at the posterior-median `c_T`. Score is EVOI on the noise-free utilities, using the existing `likelihood()` and `predictive()` with hypothetical `tap` evidence.
- Stop when the best EVOI is under `minEvoiShare x scale` and pre-move ESS is above the floor, or at `maxQuestions`. `stopReason` gains `nothing_left_to_learn`. `minQuestions` is deleted.
- `questionsAsked` is derived from the log in `index.ts`, counting answers from either source.
- 54006d7: a missing profile fact (budget, layout) is always asked for first; no stop rule applies without the brief.
**Why this approach:** EVOI picks the question that most improves the final choice, not the one that is most uncertain. About 16 questions x 2 answers over the candidate set costs under 10 ms. Deriving the count from the log makes it correct under edits.
**Verification:** Tests in `recommend.test.ts`. Tuning (`minEvoiShare` 0.003 to 0.001) is in Deviations. The first-round concern was early stopping: 891 of 900 simulated interviews ended with `nothing_left_to_learn` after 1.44 questions. The follow-up found that this is not a defect. The q=3 and q=6 figures in the first-round table were rows of the stop-rule run with regret carried forward after each stop, not forced runs. With the EVOI stop disabled (forced runs), regret in yen per month (95% CI):

| Data | Stop rule | Forced 3 | Forced 6 |
| --- | --- | --- | --- |
| Synthetic | 2,246 [2,023–2,487], 1.44 questions (891 `nothing_left_to_learn`, 9 `risk_below_threshold`) | 2,486 [2,244–2,744] | 2,241 [2,008–2,483] |
| Real local data | 9,745 [9,218–10,238], 2.28 questions | 9,593 [9,082–10,098] | 9,273 [8,801–9,808] |

Per step: when the best EVOI is near 0 the realised regret drop is also near 0 (-313 to +104 yen, noise). When EVOI is 1 yen or more, the realised drop is 3 to 4 times EVOI. The threshold (100 yen), `PAIR_POOL` and the ESS gate do not bind. No engine change; `baseline.json` is unchanged and `--check-baseline` passes.
**Open items:** The remaining gap on real data against forced 6 is about 470 yen per month, and the CIs overlap. Closing it would need multi-step value of information (KG*-style). That is a possible future improvement, not a defect.

### R4 — Choice noise by source
**Status:** fixed (as of the follow-up commit after 9248d2b; built in d667149, tuned in b0d02dc, surprise fixed in the follow-up)
**Problem:** One noise level was applied to taps and to the model's reading of free text. A tap is rarely a slip; a reading of text more often is. `strong` evidence was weighted 2, and `beta`/`tau` had two sources of truth. After the first round a further problem showed: contradictions were never flagged (persona `contradictor` 0/3). Surprise used the predictive with the lapse floor (p at least eps), so with text eps 0.10 a pick among five or more areas (threshold 0.5/n, at most 0.10) could never be flagged, and a two-outcome item needed the sum of w x L below 0.056 instead of 0.15.
**Approach:**
- `source: 'tap' | 'text'` on evidence (`shared/src/engine/types.ts`), default `text` so stored sessions still parse. The server stamps it: `agent-direct.ts` sets `tap`, the `observe` tool in `tools.ts` sets `text` and strips any model-supplied value (`ModelEvidenceSchema`).
- Per-item lapse `SOURCE_EPSILON`: 0.02 tap, 0.10 text, applied in `replay`, `predictive` and the conflict loop. `STRENGTH_ALPHA.strong` 2 to 1.5.
- Migration `0025_engine_params.sql` moves `evidence_beta_share` and `evidence_tau_share` into `model_params`; `DEFAULTS.betaShare` is removed.
- `shared/src/engine/index.ts` `observe` judges surprise and conflict attribution on the noise-free predictive, the sum of w x L (`predictive(w, L, 0)`), against the same thresholds. Epsilon still sets how far replay moves the belief. The reported `predictive` now means "chance of this answer from a consistent user" (documented in `types.ts`).
- The `contradictor` persona (`personas.ts`) is fixed too. Its old message 3 picked "the lively one" from a shortlist of five quiet areas, only a mild surprise (13–18% against a 20% chance). A later wording, "Actually, forget quiet…", was a retraction: the agent correctly removed the old evidence, leaving nothing to contradict. Message 3 is now "I want to be right in the middle of the bars and nightlife, the noisier the better."
**Why this approach:** The server knows who produced an item; the model must not be able to claim it was a tap. One home for `beta`/`tau` lets the simulation tune them (migration 0026, beta 0.03 to 0.04). Surprise asks how unlikely the answer is if the user is consistent with what we believe. The lapse floor models inconsistency, so including it hid exactly the contradictions we want to raise. Deferred: a per-user latent beta, which is weakly identified.
**Verification:** ECE of pBest 0.063 to 0.025 after tuning beta (synthetic). A new unit test in `recommend.test.ts` covers the surprise rule. `contradictor` 5/5 after the fix (95% interval 57–100%), was 0/3.
**Medium round note:** R14 adds like/dislike/magnitude surprise thresholds (0.1) and turns a found conflict into a `clarify_conflict` question. See `medium-severity.md` R14.

### R5 — One candidate set for every number
**Status:** fixed (as of commit 54006d7; built in d667149)
**Problem:** pBest used noisy utilities over a top-20 set, while regret and risk used noise-free utilities over all areas. Numbers on one card disagreed (0.549 vs 0.554).
**Approach:**
- `shared/src/engine/recommend.ts` `attachNoisy()`/`candidateSet()`: one noisy matrix over C = top 40 by expected utility plus the greedy shortlist. pBest, regret, risk and `compare` all read it.
- `index.ts` builds it lazily and caches by `(beliefVersion, profileVersion)`; `refreshNoisy` after every replay is gone.
**Why this approach:** The mismatch disappears by construction rather than by reconciling two computations.
**Verification:** Tests in `recommend.test.ts` and `invariants.test.ts`. The tautological invariant (pBest sums to 1) was removed (E5).

### E8 — Per-anchor commute caps
**Status:** fixed (as of the follow-up commit after 9248d2b; built in d667149 and the follow-up)
**Problem:** Only the main anchor could have a cap. A person with two commutes could not say "no more than 40 minutes to either". After the first round the cap was still not observable: `ShortlistItem` carried commute minutes only for the main anchor, so a firm cap on a second anchor could not be checked on the shortlist.
**Approach:**
- `AnchorSchema` gains optional `cap`. `profile.commuteCap` stays as the main anchor's cap.
- `shared/src/engine/features.ts`: `anchorCaps()`, `capHours()`, `travelHours()`, the hinge in `areaTerms` and firm-limit feasibility loop over capped anchors. `recommend.ts` noisy utilities and `explain.ts` follow.
- `api/src/agent/tools.ts` and `prompt.ts` expose `cap` per anchor.
- `shared/src/engine/recommend.ts`: `ShortlistItem.commuteMinutesByAnchor` (anchor id to one-way minutes, null if unreachable). The `recommend` tool exposes `commute_minutes_by_anchor`, which is groundable with no grounding change. `commuteMinutes` is kept for back-compatibility.
- Persona `two_commutes` now states a hard 40-minute cap on the partner's Shinagawa commute. `anchorCapSetFirm(/shinagawa|品川/i, 40)` finds that anchor by label, not position, because the model may store anchors in any order. It checks the cap is firm and at most 40, and that no shortlisted area exceeds it.
**Why this approach:** Generalising the main-anchor code to a loop keeps one code path; keeping `commuteCap` avoids breaking stored sessions.
**Verification:** Persona `two_commutes` 3/3. No dedicated unit test for caps on a second anchor.

## Harness

### H1 — Session lease and CAS
**Status:** fixed (as of commit 54006d7; built in e884fd0, fixed in 54006d7)
**Problem:** Sessions were last-write-wins. Two tabs, or a retry during a slow turn, silently overwrote each other.
**Approach:**
- Migration `0020`: `agent_sessions.version` and `lease_until`.
- `api/src/agent/session.ts`: `acquire(id, ttlMs)` is one atomic `UPDATE ... WHERE lease_until IS NULL OR lease_until < now()`. `save` is compare-and-swap on `version` and throws `SessionConflictError`. `MemorySessionStore` mirrors it.
- `api/src/routes/agent.ts` acquires before reading the session and before the stream opens, so a busy session returns JSON `409 SESSION_BUSY`. TTL is the 60 s turn deadline plus a 15 s margin. `agent-direct.ts` mutating routes use a 5 s lease.
- A 60 s `AbortSignal` goes through `loop.ts`, so the lease cannot outlive the turn.
- 54006d7: a lease carries an owner token, and `release` frees only the caller's own lease (see Review fixes).
**Why this approach:** A lease stops the conflict before work starts, so no merge logic is needed. The version check is the safety net if a lease expires mid-turn.
**Verification:** `agent.test.ts` ("409 SESSION_BUSY to a second turn while the first is running"). Checked live: a second tab gets 409.

### H2 — Area-aware grounding
**Status:** fixed (as of commit 54006d7; built in e884fd0, fixed in 54006d7)
**Problem:** The grounding check accepted any figure that appeared anywhere in the tool results. A real number quoted for the wrong area (Shibuya's rent given to Nakano) passed.
**Approach:**
- `api/src/agent/grounding.ts` `collectNumbers()` returns facts with the closest enclosing `area_id`, skips digits inside strings under keys ending in `id`, and collects area names from `name_en`/`name_ja`.
- `checkGrounding()` splits the reply into sentences and table rows. A line that names areas may quote only figures of those areas, or figures tied to no area; otherwise the flat pool applies. Text is NFKC-normalised first.
- `checkGrounding` also flags leaked tool markup (`TOOL_MARKUP`), shared with the loop's sanitiser.
**Why this approach:** Line-level scoping catches the wrong-area error without needing the model to cite sources, so it does not rely on the thing being checked.
**Verification:** `grounding.test.ts` ("rejects a right number quoted for the wrong area").
**Open items:** `formatComparison` in `tools.ts` was not changed: it already nests `a` and `b` with `area_id`, and the `diff` breakdown stays in the flat pool.

### H5 — Daily limits that hold on serverless
**Status:** fixed — needs deploy step (built in e884fd0; status corrected after review)
**Problem:** The per-minute limiter is in memory, so it does not hold across serverless instances. Opening new sessions bypassed the 40-turn cap, and there was no spend cap.
**Approach:**
- Migration `0020`: `agent_usage(day, key, turns, sessions, tokens)`.
- `api/src/agent/usage.ts`: one upsert per turn and per session, keyed `ip:<addr>` and `global`; days roll at 00:00 UTC.
- Config in `api/src/config.ts`: `AGENT_DAILY_TURNS_PER_IP` (200), `AGENT_DAILY_SESSIONS_PER_IP` (30), `AGENT_DAILY_TOKEN_BUDGET` (global, unset means unlimited). Over a limit: `429 DAILY_LIMIT` or `503 BUDGET_EXHAUSTED`.
- The in-memory limiter stays for bursts.
**Why this approach:** The database is the only state every instance shares, and it is already there, so no new service is needed.
**Verification:** Config and usage code built; no route test for `DAILY_LIMIT` or `BUDGET_EXHAUSTED` yet.
**Open items:** Deploy step: set `TRUST_PROXY=true` on Vercel. It defaults to false, and then `request.ip` is the proxy, so every user shares one daily bucket (200 turns, 30 sessions) and one busy day locks everyone out.

**Later change (low round, H19):** per-turn (80k) and per-session (1.2M, `agent_sessions.tokens_used`) token caps now sit beside the daily budget.
### H6 — Read-only database role for query_areas
**Status:** fixed — needs deploy step (as of commit 54006d7; built in e884fd0, guard fixed in 54006d7)
**Problem:** `query_areas` ran model-written SQL behind a regex guard on the main connection. One guard bug would expose private tables.
**Approach:**
- `scripts/src/agent-role.ts` (`pnpm db:agent-role`): creates or updates the login role `matchi_agent_ro` with `AGENT_DB_PASSWORD` from the environment (never in the repo), then calls `grant_agent_read_access()`.
- `api/src/application.ts` builds a one-connection pool from `AGENT_DATABASE_URL`. `query_areas` uses only that pool, in a `READ ONLY` transaction with `search_path = agent` and a 5 s timeout.
- Without `AGENT_DATABASE_URL` the tool stays disabled whatever `AGENT_QUERY_AREAS` says.
- The SQL guard stays as defence in depth (54006d7 closed the comma-join bypass).
**Why this approach:** Postgres privileges enforce access, so the guard no longer has to be perfect.
**Verification:** `sql-guard.test.ts` covers the guard. The role has not been created on a deployed database.
**Open items:** Deploy step: set `AGENT_DB_PASSWORD`, then `pnpm db:agent-role`, then `AGENT_DATABASE_URL`.

## UX

### UX1 — Timeline that keeps its turns
**Status:** fixed (as of commit 54006d7; built in 25e585e)
**Problem:** Explanations and question receipts lived in component state and vanished when the chat re-rendered. `{!agent.streaming && children}` hid the active question while a turn ran.
**Approach:**
- `web/app/agent/lib/useAgent.ts`: `timeline: TimelineItem[]`, a union of message, explanation and receipt, each with a sequence number.
- `components/Chat.tsx` renders the timeline in order; only the active unanswered question is pinned after it.
**Why this approach:** One ordered list in the hook is the single source for render, resume (UX4) and share.
**Verification:** Browser-checked.

### UX2 — Typed errors
**Status:** fixed (as of commit 54006d7; built in 25e585e)
**Problem:** Failures showed raw server text and no next step. A busy session or a daily limit looked like a crash.
**Approach:**
- `web/app/agent/lib/errors.ts` maps each code to copy and an action: `RATE_LIMITED` (wait N s), `DAILY_LIMIT` and `BUDGET_EXHAUSTED` (try tomorrow, shortlist stays usable), `TURN_LIMIT` (new chat that keeps the brief), `SESSION_BUSY` (one automatic retry), `TURN_FAILED`/`NETWORK_ERROR`/`STREAM_INTERRUPTED` (resend). Only `MODEL_NOT_CONFIGURED`, `DAILY_LIMIT` and `BUDGET_EXHAUSTED` turn chat off.
- `useAgent.ts` keeps `lastUserText` for one-tap resend.
- Server: `POST /v1/agent/session {fromId}` copies profile and evidence, clears turns (`forkSession` in `agent-direct.ts`). `loop.ts` now sends a typed code and logs detail through `onError`; it no longer sends raw `err.message`.
**Why this approach:** The fork endpoint serves both "continue in a new chat" and share links (UX4). Hiding raw messages also removes a small information leak.
**Verification:** Tests for `loop.ts` error output; browser-checked.

**Later change (low round, H18):** a turn failure is now `MODEL_TIMEOUT`, `MODEL_UNAVAILABLE`, `DATABASE_UNAVAILABLE` or `TURN_FAILED`, plus `SESSION_TOKEN_LIMIT` (H19); `errors.ts` has copy for each.
### UX3 — Progress, Stop, cards first
**Status:** fixed (as of commit 54006d7; built in 25e585e)
**Problem:** A turn took many seconds with only a spinner, could not be cancelled, and the cards updated after the prose.
**Approach:**
- `lib/trace.ts` `stepLabel()` turns a tool call into "Looking up Shibuya…", "Re-ranking areas…", "Checking the figures…", shown under the typing indicator.
- A Stop button calls the existing abort controller. `client.streamTurn` aborts after 45 s of silence (`STREAM_INACTIVITY_MS`).
- `loop.ts` emits `state` right after the last mutating tool, so cards update before the prose.
**Why this approach:** The prose stays one grounded event on purpose: a figure never reaches the screen before it is checked. Cards come from engine state, not model text, so they are safe to show early.
**Verification:** Browser-checked: progress steps and Stop.

### UX4 — Resume and share
**Status:** fixed (as of commit 54006d7; built in 25e585e)
**Problem:** A reload started a new session and lost the brief. There was no way to hand a shortlist to someone else.
**Approach:**
- Session id in `localStorage` and `?s=`; the URL wins. On mount `agentApi.getSession` runs first; the GET route now returns `turns`, and the timeline is rebuilt from them. A new session is created only on 404.
- "Share" forks the session and copies `/agent?s=<forkId>`. "Copy shortlist" (`lib/share.ts`) copies plain text with names, rent, commute, the why line and map links.
**Why this approach:** A fork means the recipient's edits never touch the owner's session.
**Verification:** Browser-checked: reload resumes the chat.

### UX5 — Honest numbers and sources
**Status:** fixed (as of commit 54006d7; built in 25e585e, extended in 432ed24)
**Problem:** Modelled rent was shown as an exact yen figure, with the "modelled" caveat only on hover.
**Approach:**
- `lib/format.ts` `aboutYen()` gives "about ¥99k" for every rent display (cards, sheet, questions; 432ed24 adds guide reply choices).
- A visible "Modelled, not a listing" label in `AreaCard.tsx` replaces the hover-only `abbr`.
- A "Sources and data dates" footer (`DataSources` in `Shortlist.tsx`) reads `/v1/data-status`.
**Why this approach:** Rounded, hedged figures match the real precision of a model built from survey data.
**Verification:** Browser-checked: "about ¥76k", the label and the footer.

### UX6 — Map and next steps
**Status:** fixed (as of commit 54006d7; built in 25e585e)
**Problem:** Cards had no location, nearest station or way to look at real listings.
**Approach:**
- `ShortlistItem` gains `lat`, `lon`, `nearestStation` and `safety` (`shared/src/engine/recommend.ts`). `nearest_station_name_*` is a new `area_features` column.
- `GET /v1/localities?ids=` (at most 10) returns polygons. `components/ShortlistMap.tsx` adapts the existing SVG `ResultsMap` into a numbered shortlist map with the anchor marked.
- Cards show nearest station and a Maps link. The sheet has "Find listings", a Google search for `{nameJa} 賃貸 {layout}`. Outbound clicks are `agent_events` items.
**Why this approach:** A search link needs no guessed portal URL formats and cannot break when a portal changes. Reusing `ResultsMap` avoids a new map dependency.
**Verification:** Browser-checked: the map renders.
**Open items:** Full map height is not confirmed.

### UX7 — Truthful grounding display
**Status:** fixed (as of commit 54006d7; built in 25e585e)
**Problem:** The client was shown a failed first pass and then a corrected reply, and struck through text that was no longer there. The display described a state the user never saw.
**Approach:**
- `loop.ts` emits `grounding` once, after the final text. The first-pass result goes only into the `TurnRecord`.
- On a final failure the client shows the cleaned text with a neutral note, "I removed a figure I couldn't verify." No strike-through. `useAgent.ts` is simplified to match.
**Why this approach:** The UI should report what was checked, not the internal retry.
**Verification:** Browser-checked; `loop.test.ts` updated.

## Evaluation

### E2 — Non-circular hidden users
**Status:** fixed (as of commit 54006d7; built in b0d02dc)
**Problem:** The simulation drew hidden users from the engine's own prior and answered with the engine's own choice model, so it measured agreement with itself.
**Approach:**
- `scripts/src/eval/simulate/users.ts`: Dirichlet feature shares scaled by an income draw independent of budget, travel-time value from a wage distribution, correlated bundles (student, family, remote worker, other), and Thurstone (probit) answers with 10% random lapses. `samplePrior` is never used for hidden users.
**Why this approach:** A test set must come from a different model than the system under test.
**Verification:** Agent q=6 regret of 2,246 yen/month on synthetic data and 9,745 on real data.

### E3 — Form baseline, seeds, intervals
**Status:** fixed (as of commit 54006d7; built in b0d02dc)
**Problem:** There was no baseline, so "the agent is good" had nothing to be compared with, and no spread.
**Approach:**
- `simulate/form.ts`: each hidden user also fills the fixed form (importance levels from weight quantiles), scored by the API's own `api/src/domain/scoring.ts`.
- `simulate.ts` reports regret at q=0 to 6 for the agent and form over 5 seeds x 3 anchors with bootstrap 95% CIs (`simulate/stats.ts`).
- `engine-loader.ts` imports `@tokyo/shared`, the same entry point as the API.
**Why this approach:** The real alternative to the agent is the existing form, so that is the comparison that matters.
**Verification:** Agent beats the form with non-overlapping CIs on both datasets (table above).

### E5 — Calibration table and ECE gate
**Status:** fixed (as of commit 54006d7; built in b0d02dc)
**Problem:** Nothing checked whether "P(best) = 60%" meant 60%. Invariant 6 (pBest sums to 1) was a tautology.
**Approach:**
- `simulate/calibration.ts`: reliability table of pBest deciles against how often the top pick is truly best, and risk against realised regret, with ECE.
- `eval:sim --check-baseline` fails if mean regret at q=6 exceeds `baseline.json` x 1.1 or ECE exceeds the baseline by 0.03. `--write-baseline` re-records it.
- Invariant 6 removed from `shared/src/engine/invariants.test.ts`.
**Why this approach:** ECE is a single number a gate can hold. The gate is synthetic only, because real data changes with every import; real numbers are reported, not gated.
**Verification:** ECE 0.025 synthetic, 0.035 real. The gate passes.

### E6 — Persona pass rate with intervals
**Status:** fixed (as of commit 54006d7; built in b0d02dc)
**Problem:** One run per persona gave a pass rate that was noise, with no record of which model or prompt produced it.
**Approach:**
- `scripts/src/eval/personas.ts`: `--repeat N` (default 5), pass rate per persona with a Wilson interval (`personas/stats.ts`).
- `personas/run-info.ts` records model, temperature, prompt hash (sha1), git SHA and data release. Results go to `scripts/src/eval/out/`, with a summary line in `history.jsonl`.
- `--allow-prod` guards only the production URL (known host plus `AGENT_PROD_URL`).
**Why this approach:** Wilson behaves at 0 and n, unlike the normal approximation. The guard is narrower than "any non-local URL" so the nightly job can run against staging.
**Verification:** 10 of 12 personas pass 3/3 or 2/3 at `--repeat 3`.

### E7 — Checks that can say n/a
**Status:** fixed (as of commit 54006d7; built in b0d02dc)
**Problem:** A check with nothing to judge counted as a pass, `likedAreaId` passed when lookup found nothing, and heuristic `expected` checks were ignored.
**Approach:**
- Checks return `pass | fail | n/a` in `personas.ts`. `anchorRefusedWithReason` is n/a without a `set_profile`; `likedAreaId` fails when lookup found nothing; `expected` checks count toward a separate score (`expectedScore`).
- `noFirmLimitViolation` replays `set_profile` results in order and judges each `recommend` result against the profile at that moment.
**Why this approach:** An honest n/a keeps the pass rate from being inflated, and a separate score keeps heuristics from failing a persona.
**Verification:** `personas.test.ts`.

### E10 — Realistic personas
**Status:** fixed (as of the follow-up commit after 9248d2b; built in b0d02dc and the follow-up)
**Problem:** The personas were English-only, short and tidy, unlike real users. After the first round, a `long_conversation` failure turned out to be the eval's own turn rate hitting the API's per-minute turn limiter (HTTP 429), so the failure measured the harness.
**Approach:**
- Added three Japanese personas (`ja_student`, `ja_commuter`, `ja_like_area`), `mixed_language`, and a 12-turn `long_conversation` that passes the 8-turn context window (`CONTEXT_TURNS`). Each must still honour a limit set in turn 1.
- `personas.ts` `postTurn` retries a 429 up to 3 times, waiting `Retry-After` (or 15 s x attempt, at most 60 s) and logging each wait. A `DAILY_LIMIT` 429 is not retried. A persistent 429 still fails the "stream completes" check.
**Why this approach:** Japanese and long chats are where context-window and language bugs live. The retry keeps the eval inside the limit without changing the limit or the agent.
**Verification:** 12 personas in total; `long_conversation` 3/3 after the retry (one wait logged), was 2/3.
**Open items:** `school_late_shift` 2/3 and `like_shimokitazawa` 2/3 in the 3-run pass were re-run 5 times: `school_late_shift` 5/5 (57–100%), model variance (the model once stored both anchors as peak); `like_shimokitazawa` 5/5 after H2a. No open items.

### E11 — Grounding and markup in every run
**Status:** fixed (as of the follow-up commit after 9248d2b; built in b0d02dc and the follow-up)
**Problem:** A persona could pass while the server had a grounding failure or leaked tool markup in a turn the transcript did not show. The check then found a real server bug: when a first reply failed grounding, the rewrite call had no tools but the history held tool calls, so the model sometimes wrote a tool call as text. `sanitizeReply` caught it, the turn fell back to `fallbackReply`, and `markupLeaked` was set. A good reply was lost; the user never saw markup.
**Approach:**
- `scripts/src/eval/personas/turn-records.ts` reads the session's `kind='turn'` rows from `agent_events` (H4) in a read-only transaction. The run asserts zero markup leaks and checks first-pass and final grounding. Without `DATABASE_URL` the check is n/a, with a warning.
- `correctionMessage` in `api/src/agent/loop.ts` now says no tools are available for the rewrite and the answer must be plain text for the person only.
**Why this approach:** The server's own record is stronger than reading the transcript. The model had no other cue that tools were off, so the fix is prompt-only, with no control-flow change.
**Verification:** Zero markup leaks; final grounding passed. An assertion in `loop.test.ts` covers the new correction message.

## Found during verification

Not one of the original 35; the count above is unchanged.

### H2a — Area lookup misses station-named neighbourhoods
**Status:** fixed (as of the follow-up commit after 9248d2b)
**Problem:** The `lookup` tool with kind "area" matched only locality names. 下北沢 is a station and neighbourhood name, but the localities are 北沢 and 代沢, so it returned nothing. The model then spent 3 to 5 lookups, and in 2 of 5 runs it gave up or hit the 6-calls-per-turn budget before recording `like_area` (persona `like_shimokitazawa`).
**Approach:**
- `api/src/agent/tools.ts`: when the in-memory locality name search finds nothing, one SQL query (`LOOKUP_STATION_AREAS_SQL`, `areasAroundStation`) takes the best-matching station, using the same text ranking as kind "station". It returns up to 3 localities containing the station or within 800 m (PostGIS `ST_DWithin` on locality geometry), nearest first, marked `matched_via: {station}`. The result shape is otherwise unchanged.
**Why this approach:** Locality polygons give the containing locality exactly. The fallback runs only on a miss, so normal lookups never touch the database. A database failure returns `lookup_failed`, like the other lookups (changed after review).
**Verification:** 下北沢 returns 北沢, 代田 and 代沢; 北沢 is unchanged. One new test in `tools.test.ts`. `like_shimokitazawa` 5/5.
**Open items:** none. Romaji queries such as "Shimokitazawa" were fixed by H2b.

### H2b — Romaji names never matched
**Status:** fixed (as of the romaji commit after 913a426)
**Problem:** Two separate causes.
- **Names lost on import.** `import:mlit` wrote the Japanese name into `station_groups.name_en`, because MLIT N02 has no English column. The reviewed table `scripts/src/import-mlit/station-romanization.ts` (487 entries, from Wikidata, Japan Post and hand review) was applied only by a separate `backfill:station-names` step. Re-running the import without it silently turned every station back to Japanese, and nothing detected it. Locally, 492 of 492 stations had `name_en` = `name_ja`.
- **Exact-spelling matching.** Even with romaji present, matching compared raw spellings. Official forms use hyphens and macrons ("Shimo-Kitazawa", "Sangen-Jaya", "Ōimachi"), so what people type ("Shimokitazawa", "Sangenjaya", "Jiyuugaoka", "Kouenji") missed.

**Approach:**
- `scripts/src/import-mlit/stations.ts`: `romanizedStationName` and `applyStationRomanization`. `import:mlit` applies the table when it writes station groups. Misses keep the Japanese name and are listed in one warning; the import never fails on them. `stationGroupId` is unchanged.
- `scripts/src/data-validate.ts`: a new check fails when any station's `name_en` has no Latin letters, and prints up to 5 examples.
- `scripts/src/backfill-station-names.ts`: now uses the same lookup. It is kept for databases imported before this change.
- `api/src/routes/lib/text-ranking.ts`: one search key, `romanizedKey` in JS and `romanizedKeySql` in SQL (built with `translate()`, no extension needed). The key lowercases, folds macrons and accents, drops everything except a–z and 0–9, and folds long vowels (ou and oo to o, uu to u). It applies only to the `*_en` columns marked `romanized`: station `name_en`, place `name_en`, and area `name_en` and `ward_name_en`. Japanese columns match as before. An empty key (a Japanese-only query) is excluded.

**Why this approach:** applying the table at write time means the import can't undo it, and the validate check catches it if it recurs. The same key on both sides makes spelling variants compare equal without an alias list to maintain. The key is only matched against, never shown, so folding a genuine "ou" across a morpheme boundary costs at most an extra match.

**Verification:**
- Local backfill: 492 updated, none missing. `data:validate` reports 0 stations without romaji.
- Local API `/v1/stations`: Shimokitazawa, "shimo kitazawa", Sangenjaya, Oimachi, Jiyuugaoka, Koenji, Kouenji, Ochanomizu, Takadanobaba and 下北沢 all return the right station first.
- Tests: key unit tests for each variant, a check that the JS and SQL keys agree, and a romaji variant in `tools.test.ts`.

**Open items:**
- The SQL key folds only the accented vowels romaji uses. Other accented letters (for example ñ) are dropped in SQL but folded in JS. That doesn't matter for Japanese place names.
- Prod was not checked, by rule. Run `pnpm data:validate` there, and `pnpm backfill:station-names` if the check fails.

## Deviations from the plan

- Extra migrations: `0023` (station-line membership), `0024` (transit params), `0025` (moves beta and tau into `model_params`), `0026` (tuned values).
- `0026` and code: `evidence_beta_share` 0.03 to 0.04; `minEvoiShare` 0.003 to 0.001 (an engine constant, not a row). On 900 synthetic hidden people this cut ECE from 0.063 to 0.025 and q=6 regret from about 2,590 to 2,250 yen/month. `evidence_tau_share` stays 0.01 because the simulation answers with taps only.
- Rent spread: a 0.08 or 0.12 base scaled by each ward's relative spread. The plan's raw formula gave sigma near 0.5 and flattened every ranking.
- The two smallest size classes have no published value and use the nearest known class.
- `--allow-prod` blocks only the production URL, so the nightly job can run against staging.
- The CI workflows build `@tokyo/shared` before typecheck (not in the plan).
- `formatComparison` was not changed (H2): it already nests per-area refs.
- R2+R3: no engine change in the follow-up. Early stopping was investigated and found not to be a defect.

## Review fixes (54006d7)

A review after the first pass found 8 bugs. All fixed in `54006d7`.

1. An expired lease could free its successor's lease. Leases now carry an owner token and `release` frees only the caller's own (`api/src/agent/session.ts`, `routes/agent.ts`, `routes/agent-direct.ts`).
2. The engine could stop before asking for budget or layout. A missing profile fact is now always asked first (`shared/src/engine/recommend.ts`).
3. A comma join bypassed the SQL guard. The guard now rejects any depth-0 comma in a FROM clause (`api/src/agent/sql-guard.ts`, `hasCommaJoin`).
4. Full-width figures escaped grounding clean-up. Sentence matching now uses the NFKC form (`api/src/agent/loop.ts`).
5. The market factor double-counted the small-unit premium. The fit now uses the engine's own modelled rent, size factor included, and scales only the per-sqm part, never the fee (`scripts/src/import-rent-reference.ts`; `sizeFactor` exported from `shared/src/index.ts`).
6. 高輪ゲートウェイ was missing from the Yamanote ring. Added to `data/rail-topology-overrides.json`, and the topology import now warns when an ordered line omits a member (`fallback-topology.ts`).
7. An early disconnect did not abort the turn. The `close` listener is now attached before the first await (`api/src/routes/agent.ts`).
8. 中野 matched inside 東中野. Grounding ignores a name whose every occurrence sits inside a longer matched name (`api/src/agent/grounding.ts`).

## Review of the follow-up round

A read-only review of `54006d7..7918316` found no outright bugs. Three risks were fixed in the last follow-up commit:

1. The second-anchor cap check read only `anchor.cap`, but the engine also treats `profile.commuteCap` as the first anchor's cap. A cap stored that way failed the check. The check now uses the engine's rule (`scripts/src/eval/personas.ts`, `anchorCapSetFirm`).
2. The same check passed when there was no shortlist to judge, and it read an unreachable (null) commute as 0 minutes. It now fails when there is no shortlist and skips unreachable areas explicitly.
3. The station fallback in area lookup returned an empty list on a database error, which the model read as "no such place". It now returns `lookup_failed`, like the station and place lookups (`api/src/agent/tools.ts`, `areasAroundStation`).

Two were accepted and not changed:

- **Old timetable refs:** station refs from a single-feed GTFS import made before the multi-feed change carry no `<feed>:` prefix. The importer ignores them and leaves them as unused rows. No database has any today, because the GTFS import has never run; `source='gtfs'` rows are 0 locally. Delete them by hand if a pre-change import ever ran.
- **Feed-name prefix:** ref prefixes are matched with `startsWith("<feed>:")`, so feeds named `a` and `a:b` would read each other's refs. Feed names come from file or directory names, so this is unlikely.

## Senior review (2026-12-03)

A review of the whole branch accepted 32 of the 35 entries, and found one bug and two wrong statuses, all fixed here:

1. D6: a refused first anchor handed `profile.commuteCap` to the next anchor. Fixed with `withAnchors`, with tests.
2. H5 was marked fixed, but needs `TRUST_PROXY=true` on deploy. Now "fixed — needs deploy step".
3. D3 was marked fixed, but its own measurement (14.7 min against 5–7) misses the target. Now "partly fixed", waiting on D4.

The review's follow-ups (events-route hardening, early stopping, rejuvenation cost, session id in the URL, retry fallback) are medium-tier work. The full review is the doc 'Matchi Review: All Issues and High-Severity Fix Verification'.
