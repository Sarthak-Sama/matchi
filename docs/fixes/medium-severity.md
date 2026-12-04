# Medium-severity findings

The architecture review ('Matchi agent: architecture and harness review', https://claude.ai/artifact/U1NFK7oKQat38eLbQvbgiR, dated 2026-11-26) lists 50 medium-severity findings: 13 engine, 10 harness, 10 data, 7 evaluation and 9 UX (UX8–UX16; there is a gap where the high round used UX1–UX7). They are recorded below as written in the review, with **Status: open**. Code references are the review's and predate the high-severity round; treat them as hints.

Work happens on branch `feat/medium-severity-fixes`. The plan (the spec) is at `~/.claude/plans/medium-severity-fixes.md`. Each entry is updated in the commit that changes it.

Entry template (same as in `README.md`):

```
### <ID> — <short title>
**Status:** open | fixed | partly fixed | fixed — needs deploy step | blocked on input — code complete (as of commit <sha>)
**Problem:** 2–4 sentences, concrete.
**Approach:** what was built, as bullets, with file paths.
**Why this approach:** the reasoning, and the alternative rejected.
**Verification:** how it was checked, with measured numbers.
**Open items:** only if any.
```

While a finding is open, **Approach** holds the review's suggested direction, marked as such. **Done so far** records what the high round already built.

## Engine

### R6 — Correlated rent and travel noise, probabilistic limits
**Status:** open
**Problem:** Rent and travel noise is drawn independently per area, but real error is shared within a ward and along a line. Rent sigma of 8–12% is far narrower than the old estimator's −25% to +30% band. Firm limits are hard cuts on point estimates. Review refs: `features.ts:23-25, 62-72, 187-189, 246-252`.
**Approach:** Review suggests: correlated (ward- and line-level) errors fitted on listing data; probabilistic feasibility, such as P(rent ≤ budget) ≥ 0.8.

### R7 — Rigid prior
**Status:** open
**Problem:** The archetype is uniform regardless of budget or layout, weights are independent with fixed signs, and "don't care" or liking a "negative" feature can't be represented. Review refs: `belief.ts:69-92`, `evidence.ts:180`.
**Approach:** Review suggests: an archetype prior conditioned on the profile, correlated weights, sign-free or spike-and-slab weights.

### R8 — Budget is the unit of every yen prior
**Status:** open
**Problem:** Every yen-valued prior is scaled by the budget, so a tight ceiling and a low income are treated alike, and commute value, amenity weights and thresholds all scale with the budget. Review refs: `belief.ts:80-83`, `features.ts:257-262`.
**Approach:** Review suggests: a separate latent affluence, informed by the time-money trade-off answer.

### R9 — Simple utility form
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** Time is linear with one hinge on the main anchor only. Transfers, crowding, last train and walk distance are absent (`nearest_station_walk_min` is loaded but never used). Counts are raw, not per capita, and supermarkets and konbini double count. One null lifestyle column drops an area entirely. Review refs: `features.ts:30-43, 140-155, 281-322`.
**Approach:** Review suggests: per-anchor hinges, transfer and walk terms, density-normalised features, impute missing values and flag low confidence.
**Done so far:** Per-anchor hinges were built by E8 in the high round (`travelHours`/`capHours` in `shared/src/engine/features.ts` loop over every capped anchor). Imputation, a station-walk term and the supermarket/konbini overlap remain.

### R10 — Accidental diversity
**Status:** open
**Problem:** `similarNearby` is declared and rendered but never set, and there is no Pareto view, so any diversity in the shortlist is accidental. Review refs: `types.ts:288`, `api/src/agent/tools.ts:213`.
**Approach:** Review suggests: spatially aware set selection and a cheapest, closest and balanced Pareto trio.

### R11 — Per-turn cost grows with the evidence log
**Status:** open
**Problem:** The utility matrix (4,000 × 937 float32, 15 MB) is rebuilt on every request, relax rebuilds the area context 6 times, and the `like_area` observe went from 42 to 106 ms over 8 items. Review refs: `index.ts:56-57, 121, 132`, `explain.ts:222`, `api/src/agent/session.ts:189`.
**Approach:** Review suggests: cache per-item log-likelihoods incrementally, keep the engine warm per session, memoise `areaTerms`.

### R12 — questionsAsked and the pick_from_set set
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** `questionsAsked` is wrong: an edit double-counts, a removal never decrements, and volunteered `prefer_area` items use up the question budget. The `pick_from_set` set comes from the model and isn't checked against the cards shown. Review refs: `types.ts:195`, `evidence.ts:62-79`.
**Approach:** Review suggests: count from the question log; take the shown set from the server.
**Done so far:** The high round (R2+R3) derives `questionsAsked` from the log (`index.ts`, `ANSWER_TYPES`), so edits no longer double-count and removals decrement. Volunteered items still count, and `pick_from_set.set` still comes from the model.

### R13 — relax and whyNot
**Status:** open
**Problem:** `relax` returns all-zero gains in the no-feasible-area case it exists for (measured with a ¥30k firm budget), and its steps are fixed. `whyNot` ignores rent, so a cheaper area can be called "dominated". Review ref: `explain.ts`.
**Approach:** Review suggests: search for the minimum relaxation; add rent and a posterior win probability to `whyNot`.

### R14 — Conflicts are only reported
**Status:** open
**Problem:** A conflicting item is never downweighted or questioned, and `like_area`, `dislike_area` and `magnitude` can never be flagged. Review refs: `index.ts:107-137`, `evidence.ts:248-262`.
**Approach:** Review suggests: ask a clarifying question when evidence conflicts; set per-type thresholds.

### R15 — No learning across users
**Status:** open
**Problem:** Every session starts from the same hand-set prior; there is no collaborative signal and no area embeddings. Review ref: `belief.ts:36-60`.
**Approach:** Review suggests: log (profile, evidence, final pick); fit a hierarchical prior; learn area embeddings from co-selection and POI text.

### R16 — Uncertainty shown as point values
**Status:** open
**Problem:** Uncertainty is reported as point values only. At zero evidence the shortlist looks confident ("risk ¥11"), and nothing marks it as driven by the prior. Review ref: `types.ts:318-331`.
**Approach:** Review suggests: intervals and an "information so far" indicator.

### R17 — Missing evidence types
**Status:** open
**Problem:** There is no evidence type for no preference, household (kids, pets, car, partner's commute), amenity-vs-rent, ranking or implicit feedback. Review ref: `types.ts:193-212`.
**Approach:** Review suggests: add them, with implicit signals weighted low.

### R18 — Rent computed in two places
**Status:** open
**Problem:** Rent is computed in two places with different inputs and clamps, so `/find` and `/agent` can show different rents for the same area. Review refs: `shared/src/domain/rent.ts:84-96` vs `features.ts:62-72`.
**Approach:** Review suggests: one shared rent function.

## Harness

### H3 — Grounding ignores non-numeric claims
**Status:** open
**Problem:** Grounding checks figures only. Names, rankings, superlatives such as "quietest" and spelled-out numbers pass unchecked. Review ref: `agent/grounding.ts`.
**Approach:** Review suggests: check claims for named areas and superlatives against the shortlist; consider an LLM verifier on high-stakes replies.

### H7 — Serial latency
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** Tools in one round run one at a time, lookup must come before `set_profile`, and the model translates names to Japanese itself. That is 3–5 serial model calls, and the reply is buffered into one text event. Review refs: `agent/loop.ts:13-15, 190-240, 274`, `agent/prompt.ts:29`.
**Approach:** Review suggests: run independent tools in parallel; let `set_profile` accept free-text place names and resolve them server-side; stream token deltas.
**Done so far:** Nothing built yet for parallelism or place resolution. Token streaming is rejected, not deferred: the UX3 rule keeps every figure off the page until grounding has checked it.

### H8 — Model client robustness
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** The model client has no retry, backoff, turn deadline or `max_tokens`, and a truncated stream is treated as complete. The worst case is 7 × 25 s. Review ref: `agent/model-client.ts`.
**Approach:** Review suggests: a turn deadline of about 30 s, one retry on 5xx or 429, `max_tokens`, and a check of the finish reason.
**Done so far:** The high round added `max_tokens` (1,500), a 25 s per-call timeout (`model-client.ts`) and a 60 s turn deadline (`routes/agent.ts`, H1). There is still no retry, and a `length` finish is treated as complete.

### H9 — Prompt layout defeats prefix caching
**Status:** open
**Problem:** The per-turn state summary sits at the end of the system message, before the history, and column comments are resent even though `query_areas` is off. Review refs: `agent/prompt.ts:106-119`, `agent/loop.ts:148-152`.
**Approach:** Review suggests: static rules first, then history, then the state block last; drop unused tool docs; set cache controls where the provider supports them.

### H10 — Context grows without bound
**Status:** open
**Problem:** Every evidence quote is resent each turn with no length cap or dedup, so repeating "I hate noise" three times counts it three times. The last-8-turns window loses facts not captured in state. Review refs: `agent/prompt.ts:83-88`, `shared/src/engine/types.ts:189`.
**Approach:** Review suggests: cap and dedup evidence, and merge repeats; keep a rolling summary of turns that have dropped out of the window.

### H11 — State saved only at turn end
**Status:** open
**Problem:** State is saved only at turn end. A function kill, timeout or deploy loses tool changes the UI already showed. There is no idempotency key and no declared `maxDuration`. Review refs: `routes/agent.ts`, `agent/loop.ts`.
**Approach:** Review suggests: save after each mutating tool; an idempotency key per turn; set the Vercel duration explicitly.

### H12 — Empty reply after a failed grounding retry
**Status:** open
**Problem:** After a failed grounding retry, `dropSentences` can empty the reply, and the empty turn is still stored. Review refs: `agent/loop.ts:40-58, 272-278`.
**Approach:** Review suggests: fall back to the template reply when the text is empty; drop clauses, not whole sentences.

### H13 — Heavy, unmeasured cold start
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** Each instance loads the rail graph, the feature store and the samples, and every get replays the engine from the seed. Nothing measures it. Review refs: `app.ts:14-27`, `agent/session.ts:221-238`, `agent/feature-store.ts:61-68`.
**Approach:** Review suggests: precompute a feature bundle stored as a blob; cache engine snapshots instead of replaying them; measure cold-start time.
**Done so far:** No part built. Measuring cold start and keeping restored engines warm per instance are planned; the precomputed blob bundle is deferred.

### H14 — Session versioning
**Status:** open
**Problem:** A schema change silently resets every live session. Anchor-time arrays are matched to areas by position, with no length or data-version check. Review refs: `agent/session.ts:100-113, 185-187`, `db/migrations/0019_agent_sessions.sql`.
**Approach:** Review suggests: a version column plus migrations; store a data-version hash and check it on load.

### H15 — Tool footguns
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** There are three id shapes to chain, `set_profile` replaces the whole anchor list, anchor ids depend on position, and `observe` always returns ok. Review refs: `agent/tools.ts:414-459, 497`.
**Approach:** Review suggests: stable anchor ids, add and remove operations, and an `observe` result that reports rejections and merges.
**Done so far:** `observe` already returns a per-item `ok`/`error` (`tools.ts`), so rejections are visible. Anchor ids are still positional (`anchor_<i>`), and `set_profile` can only replace the anchor list.

### H16 — Injection defence is one sentence
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** The only injection defence is one sentence in the prompt. Anchor labels and evidence quotes (which can come from OSM names) enter the system role unwrapped. Review refs: `agent/prompt.ts:39, 70, 87`.
**Approach:** Review suggests: wrap all user- and OSM-sourced text, and move it out of the system role into a data message.
**Done so far:** Area and POI names already arrive wrapped in `untrusted_text` (high round, `tools.ts`, `prompt.ts`). Anchor labels and evidence quotes are not wrapped, and the state sits in the system role.

## Data

### D9 — Sparse land value
**Status:** partly fixed (as of the W1 data commit). The L02 loader is built; the engine change is in W2.
**Problem:** There are 797 residential L01 points, about 0.85 per locality, and 114 localities whose nearest point is over 1 km away. The engine applies the land multiplier at any distance. The `land_price_used_fallback` flag reaches the engine but only labels the card.
**Approach (data, W1):**
- `scripts/src/import-land-survey.ts` (`pnpm import:land-survey --file <L02 geojson>`) loads the prefectural survey (都道府県地価調査) residential points into `land_prices` with `source = 'mlit-l02'`, and assigns `ward_code` by ward polygon.
- `land_prices.source` already existed (L01 is tagged `'mlit'`), and `import:mlit` replaces only `source='mlit'`, so no migration was needed and L01 is untouched.
- `scripts/src/derive/land-value.ts` already reads every residential row whatever its source, so the IDW land value uses both sets with no logic change.
**Why this approach:** L02 adds points for the same land-value concept at no modelling cost. Transaction prices (不動産取引価格情報) are a different quantity (deal prices) and are left out.
**Verification:** `import-land-survey.test.ts` parses a 3-feature fixture with source `mlit-l02`. The D19 check reports 12.2% of localities with the nearest point over 1 km (L01 only).
**Open items:**
- Input: MLIT 国土数値情報 L02 for Tokyo (L02-xx_13 GeoJSON) into `data/raw/mlit/`, then `pnpm import:land-survey --file … && pnpm derive`.
- The L02 attribute names (`L02_001` use code `000` = residential, `L02_006` price) are assumptions, documented in the importer header. Check them against the real file.

### D11 — No family or daily-life infrastructure
**Status:** fixed (as of the W1 data commit). The data is loaded and in the view; it is shown in the area sheet in W4. No engine feature uses it yet (see Open items).
**Problem:** OSM import knew only supermarket, grocery, convenience, restaurant, cafe, bar, `health` and `landmark`. `health` lumped clinics, pharmacies and hospitals. Schools and offices were `landmark`. Daycare, libraries and gyms were not imported at all, so a family could not ask about any of them.
**Approach:**
- `scripts/src/import-osm/parse.ts` and `query.ts` add categories:
  - `daycare` (amenity=kindergarten|childcare);
  - `school_primary`, `school_secondary` and `school_other` (amenity=school; by `isced:level`, else 小学校 or 中学校/高等学校 in the name);
  - `hospital` (split out of `health`);
  - `library`;
  - `gym` (leisure=fitness_centre|sports_centre).
- Migration `0027_locality_daily_life.sql` adds `locality_metrics.daycare_count`, `school_primary_count`, `school_secondary_count`, `hospital_count`, `library_count` and `gym_count`. The derive `amenities` CTE (`scripts/src/derive/localities.ts`) counts them as medians over the 9 sample catchments, like the other counts.
- `0029_area_features_v2.sql` appends them to `agent.area_features`, and `api/src/agent/feature-store.ts` loads them (D12 entry).
**Why this approach:** It reuses the existing category map, catchment and median, so the new counts mean the same as the old ones. They are not engine features yet: adding a feature changes the prior for every session and needs its own prior weights (R7 in this round reshapes the prior; R17's `household` evidence is the place to use them later). Data first, display second, utility later.
**Verification:** Local Overpass re-import (`pnpm import:osm --download`, local DB only): daycare 3,127, school_primary 1,186, school_secondary 958, school_other 454, hospital 559, library 385, gym 1,172. Mean per locality: daycare 8.6, library 1.3. Test: a 小学校 name classifies as `school_primary` (`import-osm.test.ts`).
**Open items:**
- Side effects, accepted:
  - `health_count` no longer includes hospitals, so the engine's `health` feature now means clinics and pharmacies (6,604 to 6,050 POIs);
  - `amenity=school` is no longer `landmark`, so schools lose destination priority in place search (landmark 11,239 to 8,797).
- School catchments and nursery waitlists still need data that is not in OSM.

### D12 — No demographics, building age, hills or crowding
**Status:** blocked on input — code complete (as of the W1 data commit) for the census part. Density and persons per household are fixed. PLATEAU building age, slope and line crowding are deferred.
**Problem:** Population density and persons per household were in `agent.area_features` but never loaded. There was no age or nationality data, and no building age, slope or crowding.
**Approach:**
- `api/src/agent/feature-store.ts` now loads `population_density_per_km2`, `persons_per_household` and `fire_rank` (already in the 0022 view).
- Migration `0028_locality_census.sql`: `locality_census(locality_id, share_age_0_14, share_age_20_39, share_age_65_plus, share_foreign, source, vintage)`.
- `scripts/src/import-census.ts` (`pnpm import:census --file <csv>`) loads a CSV with header `ward_code,name_ja,pop_total,pop_0_14,pop_20_39,pop_65_plus,pop_foreign`. The file header explains how to map the e-Stat 小地域 table columns to it. Chōme rows are summed per locality and joined by ward plus `normalizeLocalityName`. Unmatched rows are logged, never guessed. It is a full reload.
- `0029_area_features_v2.sql` appends the four shares to the view; `AreaFeatures` (`shared/src/engine/types.ts`) has them as optional fields.
**Why this approach:** This is the `import-safety.ts` pattern, which already reached 95–100% match rates on the same name join. A neutral CSV header lets the loader be tested without the real e-Stat download.
**Verification:** `import-census.test.ts`: a 3-row fixture, with two chōme rows summed into one locality and one unmatched row reported.
**Open items:**
- Input: e-Stat 2020 国勢調査 小地域集計 for Tokyo, age (5-year bands) and nationality by 町丁・字, as CSV. Then run `pnpm import:census --file <csv>`.
- Deferred (too big): PLATEAU building age, GSI DEM slope and MLIT line crowding. Each is a new large spatial dataset.

### D13 — OSM bias
**Status:** partly fixed (as of the W1 data commit). Dedup and the late-night estimate are done. R9 (W2) imputes the nulls. Walking isochrones and a second source per category are deferred.
**Problem:** A missing `opening_hours` tag counted as "not late-night", and only about 1 in 9 eateries carries one, so `late_night_count` mostly measured tagging. A place mapped as both a node and a building way counted twice. Counts use straight 800 m circles.
**Approach:**
- Dedup: `scripts/src/import-osm/dedup.ts` (`dedupePois`), called from `scripts/src/import-osm.ts`. It collapses POIs of the same category with the same NFKC-normalised name within 30 m, keeps the node, and logs the count. Unnamed POIs are never merged.
- Late night (`scripts/src/derive/localities.ts`):
  - per sample catchment, the estimate is `late_night_tagged × venues / venues_with_hours` over restaurants, cafes and bars, computed only when at least 5 venues carry hours;
  - the locality takes the median over samples;
  - `late_night_count` (and `norm_amenity_late_night`) is NULL when no sample can estimate it, or when the restaurant/bar hours coverage is under 5%.
  - Migration `0027` drops the column's NOT NULL and default 0, and adds `late_night_coverage`.
- The legacy `/find` path keeps its old meaning (unknown = 0) with a `COALESCE` in `api/src/routes/lib/candidates.ts`.
**Why this approach:** The plan said "null when coverage is below 0.2". Measured, average coverage is 0.116, so that nulled 816 of 937 localities and would have erased the feature. Scaling the tagged share up to all venues keeps the signal wherever there is a sample to read it from, and leaves null only where there is none. A null is honest; R9 imputes it, so the area is not excluded.
**Verification:** Local re-import: dedup removed 386 of 63,896 POIs. After derive, `late_night_count` is null for 351 of 937 localities (they have fewer than 5 venues with hours); the median estimate is 34.5. Test: a node and way pair within 30 m collapses (`import-osm.test.ts`). `data:validate` passes.
**Open items:**
- The estimate's scale is far above the engine's fixed "enough" level of 6, which R9 must re-derive from data. See R9.
- The station-level count (`derive/amenities.ts`) is not gated.
- Walking isochrones (street-network catchments) and a second source per category are deferred (too big: street routing).

### D14 — Quietness is a proxy blend
**Status:** blocked on input — code complete (as of the W1 data commit)
**Problem:** The quietness score is 0.5 zoning + 0.3 road and rail exposure + 0.2 bars, with hand-picked weights and nothing to check them against. Traffic volume, train frequency and flight paths are absent.
**Approach:**
- `scripts/src/validate-quietness.ts` (`pnpm validate:quietness --labels <csv>`) reads `agent.area_features` and prints the Spearman rho against 1–5 hand labels of four columns: `residential_zoning_share`, `road_rail_exposure_share` (negated), `bar_count` (negated) and `quietness_raw`. It exits 1 if `quietness_raw` has rho under 0.4 or cannot be computed.
- `data/quiet-labels.example.csv` shows the label format (`locality_id` or `name_ja` + `ward_code`, `label`).
**Why this approach:** The agent engine does not use the blend: it already has three separate features (`residential_calm`, `road_rail_exposure`, `bars`) whose weights the person's answers set. The blend only feeds the legacy `/v1/optimize` axis. So the useful question is whether the components track what people mean by quiet, and that needs labels, not new weights.
**Verification:** Typecheck only; there are no labels to run it on yet.
**Open items:**
- Input: `data/quiet-labels.csv`, about 30 localities rated 1–5 by someone who knows them.
- Published road, rail and Haneda approach noise data is deferred (new spatial datasets).

### D15 — Manual, full-replace refresh
**Status:** partly fixed (as of the W1 data commit). The release id and staleness flag are built; the runtime reload is in W3.
**Problem:** Refresh was manual and full-replace and ended with "restart the API now". The feature store was cached for the process lifetime, and nothing named the data a session or an answer was built on.
**Approach (W1):**
- Migration `0032_data_releases.sql`: `data_releases(id, created_at, catalog_sha, import_runs)`.
- `scripts/src/lib/data-release.ts` `recordDataRelease`: the id is `YYYYMMDD-<8 hex of sha1 over the latest import_runs ids and the catalog sha>`. It is idempotent (ON CONFLICT DO NOTHING), and called at the end of `pnpm derive` and `pnpm data:refresh`.
- `/v1/data-status` (`api/src/routes/data-status.ts`) adds `release`, `stale` (no release, or older than 400 days) and `featureSources` (D16). The existing `sources` (import runs) is unchanged. `dataStatusSchema` (`shared/src/contracts/response.ts`) gains the three optional fields.
**Why this approach:** One id derived from what was actually imported can be stored with a session (H14) and compared cheaply by the API (W3), so a refresh no longer needs a restart. 400 days, because the census and survey sources are annual.
**Verification:** `data-release.test.ts` (id format, determinism). Local derive recorded release `20261204-2d1447bf`. The D19 release check passes.
**Open items:** The scheduled incremental refresh is deferred as too big: the importers are full-replace by design.

### D16 — Thin provenance
**Status:** partly fixed (as of the W1 data commit). The provenance table and loading are built; exposure to the agent (W3) and the UI (W4) come later.
**Problem:** Access confidence was constant low. The agent loaded 28 of 53 `area_features` columns, and nothing told the agent or the page where a feature came from or how good it was.
**Approach (W1):**
- `0029_area_features_v2.sql` adds `agent.feature_sources(feature, source, vintage, confidence)`, seeded with the 13 engine features plus `rent`, `commute` and `census`. Confidence: OSM counts medium; census and zoning high; modelled rent medium; `connectedness` and `commute` low (topology-only until GTFS). Vintage is NULL for OSM features, since no date is recorded.
- `api/src/agent/feature-store.ts`: `FeatureStore.sources`, plus the loaded density, persons per household, fire rank, daily-life counts and census shares. It tolerates a missing table (42P01).
- `/v1/data-status` returns the rows as `featureSources` (D15).
**Why this approach:** One small table is the single place to state provenance, and both the agent and the page read it from there. Access confidence stays low on purpose: every rail edge is topology-estimated until the ODPT timetables load (D1), and saying otherwise would overstate it.
**Verification:** `feature-store.test.ts` maps the new columns and sources, and loads a store with the late tables missing. Local DB: 16 `feature_sources` rows.
**Open items:** Real access confidence needs `ODPT_ACCESS_TOKEN` (high-round input).

### D17 — Feature table design
**Status:** open
**Problem:** The view only appends columns and has no version. Locality ids are hashes of the Japanese name rather than the national town code (KEY_CODE). Review refs: migrations 0011–0016.
**Approach:** Review suggests: a versioned feature table keyed on the national town code; a long-format `locality_feature(feature, value, source, version)`.

### D18 — No area similarity or alias layer
**Status:** partly fixed (as of the W1 data commit). The alias table and loading are built; lookup by alias is in W3.
**Problem:** People name neighbourhoods by colloquial or station names ("Shimokita", "Sancha", "Nakameguro") that are not official 町 names. H2a and H2b cover station names and romaji spellings, but there was no alias table and no "places like X".
**Done before this round:** H2a (`areasAroundStation`) and H2b (`romanizedKey`) made "Shimokitazawa" find 北沢, 代田 and 代沢 (`like_shimokitazawa` 5/5).
**Approach (W1):**
- Migration `0031_locality_aliases.sql`: `locality_aliases(alias, alias_key, locality_id, source)`, indexed on `alias_key`, readable by the agent role.
- `data/locality-aliases.csv`: a starter list of 21 aliases, 36 rows (one alias may cover several 町). Every (ward, name) pair was checked against the local DB. Each row is marked "starter; needs review".
- `scripts/src/import-locality-aliases.ts` (`pnpm import:locality-aliases --file …`): `alias_key` is `romanizedKey(alias)`, or for Japanese aliases an NFKC-lowercased form without spaces or punctuation (`romanizedKey` empties Japanese text).
- `FeatureStore.aliases` loads them.
**Why this approach:** A curated table is the only reliable source for colloquial names. Reusing the H2b key means "Shimokita" and "shimo-kita" match the same row.
**Verification:** Local import: 36 rows loaded.
**Open items:**
- Input: review of `data/locality-aliases.csv`.
- Area embeddings for "places like X" are deferred with R15. R10's feature-similar areas cover part of it.

### D19 — data:validate checks existence and ranges only
**Status:** fixed (as of the W1 data commit)
**Problem:** `data:validate` checked that tables existed and values fell in ranges, so it would have caught none of the data findings (D1–D13).
**Approach:** 13 new checks in `scripts/src/data-validate.ts`, in the existing `checks` style. A new `warnOnly` flag reports without failing.
- No locality has a null or negative population, or zero population with households.
- The 23-ward total is within 5% of the 2020 census (9,733,276).
- `rent_per_sqm_yen` is within 1,500–8,000.
- At most 15% of localities have their nearest land-value point over 1 km away (warn only until the L02 data exists, D9).
- Safety match rates are at least 90% for quake rank, flood share and crime rate.
- Each core POI category has at least 100 rows, and no category holds over 60% of POIs.
- `locality_id` is unique, and every locality has a `locality_metrics` row.
- A data release exists and is at most 400 days old (D15).
- `rent_stats.market_factor` is within 0.8–1.6 when listing references exist.

The golden-journey MAE and Yamanote ring checks were already there (D4, D2).
**Why this approach:** Each check encodes a failure that actually happened or nearly did: uninhabited areas (D5), wrong rent sources (D7), sparse land points (D9), safety joins (D10), lost romaji (H2b). Checks that need missing inputs (`commute_reference`, `rent_reference`) skip with a warning instead of passing silently.
**Verification:** Local DB after this wave's migrations, OSM re-import and derive: all checks pass or skip as designed. Census delta 0.0003%; rent 1,930–4,504 yen/m²; far land points 12.2%; safety match 98 / 100 / 95.2%; largest POI category 27.8%; release age 0 days.

## Evaluation

### E4 — The sim skips the real question policy
**Status:** fixed (by the high round, b0d02dc; confirmed at 42fcf1a)
**Problem:** The review found that the simulation chose its own questions and stop point instead of the engine's `nextQuestion` and `shouldStop`, so it measured a policy the product does not run.
**Approach:** Already in place since the high round's E2/E3 rewrite:
- `scripts/src/eval/simulate.ts` calls `engine.recommend(SHORTLIST_K)` at every step and answers `rec.nextQuestion` unless `rec.shouldStop` is set or there is no question. `bestQuestion`, the EVOI stop rule and `maxQuestions` therefore all run inside the real engine (`shared/src/engine/recommend.ts`).
- After a stop, regret is carried forward and counted in `carriedForward`.
**Why this approach:** Not rebuilt. The finding predates the rewrite.
**Verification:** Code read at 42fcf1a (the `recommend`/`shouldStop` path in `simulate.ts`). The high round's measured table (stop rule 1.44 questions on synthetic, 2.28 on real) comes from this path.
**Open items:** There is no CLI flag for the forced runs (EVOI stop off) quoted in the high log's R2+R3 entry, so they cannot be reproduced. The Eval wave adds `--no-stop`.
### E9 — Persona failure causes
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** Student: the prompt never defines firm vs soft. Late shift: period silently defaults to peak and the prompt never mentions off-peak. Out of coverage: Yokohama is reachable, so it's never refused. Shimokitazawa: no such area in the DB. Contradictor: `surpriseThreshold` is 0 for `magnitude` and `like_area`, so they can never be flagged. Review refs: `api/src/agent/prompt.ts`, `anchor-times.ts:169-176`, `evidence.ts:248`.
**Approach:** Review suggests: decide the intended behaviour, then fix the product or the persona, keeping one source of truth.
**Done so far:** Three of the five causes were fixed in the high round: out of coverage (D6, `out_of_coverage` 3/3), Shimokitazawa (H2a/H2b, 5/5) and contradictor (R4 judges surprise without the lapse floor, plus a persona wording fix, 5/5). Left: the prompt still defines neither firm vs soft nor off-peak/late return (`api/src/agent/prompt.ts`). Like, dislike and magnitude thresholds are still 0 and move to R14.

### E13 — No LLM judge
**Status:** open
**Problem:** Keyword regexes stand in for reply quality; there is no judge of whether a reply is faithful or helpful. Review ref: `personas.ts`.
**Approach:** Review suggests: a rubric judge (faithful, helpful, asks one good question), checked against human labels.

### E14 — No latency, token or cost record
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** Latency, tokens and cost are not recorded, the runner has no timeout or 429 back-off, and a turn can take minutes (25 s × 7 calls). Review refs: `personas.ts:27-33, 507-516`, `model-client.ts`.
**Approach:** Review suggests: record p50/p95 time and tokens per turn; set budgets in the gate.
**Done so far:** The runner retries a per-minute 429 (E10). Turn records (H4) already hold per-call ms and tokens in `agent_events`, but the runner neither reads nor reports them, and `postTurn` has no timeout.

### E15 — Untracked results, eval against prod
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** Results are gitignored, with no timestamp, git SHA or data version. The eval ran against prod and left sessions in the prod table. Review ref: `scripts/src/eval/out/.gitignore`.
**Approach:** Review suggests: stamped, tracked results with a baseline file and diff; require `--allow-prod`.
**Done so far:** Persona results carry a timestamp, git SHA, prompt hash and data release (`personas/run-info.ts`, committed `history.jsonl`), and `--allow-prod` guards the production URL (E6). Left: the sim output carries no stamp, and there is no tracked persona baseline to diff against.

### E16 — No red-team tests
**Status:** open
**Problem:** There are no adversarial tests: injection in OSM names, prompt leaks, markup smuggled in user text, absurd budgets. Review ref: `tools.test.ts:113` only.
**Approach:** Review suggests: a small adversarial suite, scripted for CI and live nightly.

### E17 — Test gaps
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** There is no golden shortlist on frozen real data, no two-anchor test, no concurrent-turn test, and no render or e2e tests for the page. The sim loads engine source by path instead of the package export. Review refs: `vitest.config.ts:5-8`, `engine-loader.ts:3-9`.
**Approach:** Review suggests: a golden snapshot, a concurrency test, a Playwright smoke test.
**Done so far:** A concurrent-turn test exists (`api/src/routes/agent.test.ts`, 409 SESSION_BUSY), and `engine-loader.ts` imports the engine from `@tokyo/shared`; only the synthetic fixtures and the form scorer load by path. Left: a golden shortlist on frozen real data, an engine test for a cap on a second anchor, and any render or e2e test.

## UX (`web/app/agent/`)

### UX8 — Confidence is overstated
**Status:** open
**Problem:** The meter shows 5/5 "enough to go on" even when the engine only ran out of questions. Review refs: `lib/derive.ts:50`, `QuestionTurn.tsx:75` vs `WorkingDrawer.tsx:80`.
**Approach:** Review suggests: drive the meter from risk in yen, with honest wording when the question limit is hit.

### UX9 — "Strong match / Possible" reads as a fit score
**Status:** open
**Problem:** The label is really P(best), which reads as a fit score; the top pick can say "Possible". Review ref: `lib/derive.ts:18-24`.
**Approach:** Review suggests: wording relative to the list, such as "one of three close options".

### UX10 — No trade-off against #1
**Status:** open
**Problem:** Cards show no trade-off against the top pick in yen or minutes, `vsMedian` is unused, and the why-line can be empty. Review refs: `AreaCard.tsx:8-43, 83`.
**Approach:** Review suggests: a delta line on each card: "¥8k cheaper, +6 min, quieter".

### UX11 — Coarse feedback
**Status:** open
**Problem:** There is no pin or hide, no reason after "Not for me", and chips can't change strength or show how they were read. Review refs: `lib/evidence.ts:53-59`, `YourBrief.tsx:46-56`.
**Approach:** Review suggests: one-tap reasons mapped to evidence, Hide and Pin, a strength toggle on chips.

### UX12 — Comparison is one-vs-one in engine terms
**Status:** open
**Problem:** Comparison is one-vs-one inside a sheet and answers in engine terms ("62% of the possibilities I checked"). Review refs: `AreaSheet.tsx:131-177`, `ExplanationTurn.tsx:21-38`.
**Approach:** Review suggests: pick 2–3 cards for a side-by-side view with a plain verdict.

### UX13 — Starter chips submit invented data
**Status:** open
**Problem:** Starter chips submit invented personal data. The checklist implies three required inputs, but any one unlocks a ranked list, so cards can rank without a commute. Review refs: `Chat.tsx:10-14, 127`, `ShortlistPane.tsx:75-79`.
**Approach:** Review suggests: starters fill the input box instead of sending; label rankings that have no anchor yet.

### UX14 — Two questions and two roundings
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** The model's trailing question and the inline question can both appear, and rent is rounded differently in chat and on cards. Review refs: `api/src/agent/prompt.ts:26`, `QuestionTurn.tsx:84`.
**Approach:** Review suggests: one place for questions per turn, one rounding rule everywhere.
**Done so far:** The prompt already says the question goes alone on the last line and that the UI renders the area cards (`prompt.ts`). The UI can still show both the model's trailing question and the inline one, and chat and cards format rent differently.

### UX15 — friendlyText rewrites the user's words
**Status:** open
**Problem:** `friendlyText` regex-rewrites the user's own messages ("short-term lease" becomes "short-factor lease"). Review refs: `lib/derive.ts:107-121`, `Chat.tsx:163`.
**Approach:** Review suggests: never change text the user wrote; fix the vocabulary at its source.

### UX16 — English-only UI
**Status:** open
**Problem:** The UI is English-only while Japanese input is accepted, and the prompt sets no rule for reply language. Review refs: `web/app/layout.tsx:36`, `prompt.ts:29-35`.
**Approach:** Review suggests: reply in the user's language, mark Japanese text with `lang="ja"`, then add i18n.
