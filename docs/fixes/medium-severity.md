# Medium-severity findings

The architecture review ('Matchi agent: architecture and harness review', https://claude.ai/artifact/U1NFK7oKQat38eLbQvbgiR, dated 2026-11-26) lists 50 medium-severity findings (a 51st, R19, was found in round 2): 13 engine, 11 harness, 10 data, 7 evaluation and 9 UX (UX8–UX16; there is a gap where the high round used UX1–UX7). They are recorded below as written in the review, with **Status: open**. Code references are the review's and predate the high-severity round; treat them as hints.

Work happens on branch `feat/medium-severity-fixes`. The plan (the spec) is at `~/.claude/plans/medium-severity-fixes.md`. Each entry is updated in the commit that changes it.

## Crucial follow-ups (deferred by the product owner, 2026-12-07)

These need a person's time and review, so they wait until after this round. They are essential: do not launch to real users without them.

1. **E13: rate the judge against a human.** Run `pnpm judge:rate` (opens http://127.0.0.1:4173, 45 replies, about 30 minutes, resumable). Score each reply 1–5 on faithful, answers, no jargon and one question; the judge's scores are hidden. Then run `pnpm eval:personas --calibrate scripts/src/eval/personas/judge-labels.human.jsonl` and record Cohen's κ per criterion in the E13 entry. Until then the judge's scores are only checked against model labels, and persona-run judge results should not be trusted on their own.
2. **R15: learning across users, before launch.**
   - Review the opt-in checkbox wording (`web/app/agent/components/ShareOutcome.tsx`).
   - Decide and build a retention rule for `public.session_outcomes` (none exists: rows are kept until the person unticks).
   - After launch, once 500 or more consented sessions exist, run `pnpm exec tsx scripts/src/fit-priors.ts --out data/fitted-priors.json` against the database holding the sessions (see R15), compare against the hand-set priors on the simulator and real outcomes, and only then set `FITTED_PRIORS_PATH`. The public-statistics file `data/public-priors.json` is the candidate base for that fit.

## Round summary

Status of all 50 findings after this round. The word is read from each entry's Status line. Round 3 (2026-12-05) took up R9, D12, E13 and R15. "Deploy step" marks H13 and H14, which count as fixed. Round 2 (2026-12-05) took up the items that were blocked, partly fixed or deferred, and added R19.

Commits: ecb1a82 (data), 24a7389 (engine), c63d4e7 (harness), f0fc67b (web), c62e1ca (eval), b5b5e31 (fixes found by the persona runs and the branch review), 6c7a170 (`useCompare` snapshot). Round 2: 14410a7 (data), 44de950 (rent and area profile endpoint), 39d71a9 (web and Playwright), bfe5c88 (eval and grounding), 550b014 (prompt). Round 3: c475a5f, bd6c7ba. Round 5: 71e204f, 0a7593b, 0bdb1a8.

Counts: 49 fixed, 2 partly fixed (E13, R15), 0 blocked on input, 0 deferred. That is the 50 findings of the review (48 fixed, 2 partly fixed) plus R19, found in round 2. After round 3 the counts were 48 fixed, 3 partly fixed (R9, E13, R15). After round 2 the counts were 47 fixed, 3 partly fixed (R9, D12, E13), 1 deferred (R15). After round 1 the counts were 38 fixed, 6 partly fixed, 4 blocked on input, 2 deferred.

| ID | Finding | Status |
| --- | --- | --- |
| R6 | Correlated rent and travel noise, probabilistic limits | fixed |
| R7 | Rigid prior | fixed |
| R8 | Budget is the unit of every yen prior | fixed |
| R9 | Simple utility form | fixed |
| R10 | Accidental diversity | fixed |
| R11 | Per-turn cost grows with the evidence log | fixed |
| R12 | questionsAsked and the pick_from_set set | fixed |
| R13 | relax and whyNot | fixed |
| R14 | Conflicts are only reported | fixed |
| R15 | No learning across users | partly fixed |
| R16 | Uncertainty shown as point values | fixed |
| R17 | Missing evidence types | fixed |
| R18 | Rent computed in two places | fixed |
| R19 | Rents far below market (found in round 2) | fixed |
| H3 | Grounding ignores non-numeric claims | fixed |
| H7 | Serial latency | fixed |
| H8 | Model client robustness | fixed |
| H9 | Prompt layout defeats prefix caching | fixed |
| H10 | Context grows without bound | fixed |
| H11 | State saved only at turn end | fixed |
| H12 | Empty reply after a failed grounding retry | fixed |
| H13 | Heavy, unmeasured cold start | fixed (deploy step) |
| H14 | Session versioning | fixed (deploy step) |
| H15 | Tool footguns | fixed |
| H16 | Injection defence is one sentence | fixed |
| D9 | Sparse land value | fixed |
| D11 | No family or daily-life infrastructure | fixed |
| D12 | No demographics, building age, hills or crowding | fixed — needs deploy step |
| D13 | OSM bias | fixed |
| D14 | Quietness is a proxy blend | fixed (labels are model judgement) |
| D15 | Manual, full-replace refresh | fixed |
| D16 | Thin provenance | fixed |
| D17 | Feature table design | fixed |
| D18 | No area similarity or alias layer | fixed |
| D19 | data:validate checks existence and ranges only | fixed |
| E4 | The sim skips the real question policy | fixed |
| E9 | Persona failure causes | fixed |
| E13 | No LLM judge | partly fixed |
| E14 | No latency, token or cost record | fixed |
| E15 | Untracked results, eval against prod | fixed |
| E16 | No red-team tests | fixed |
| E17 | Test gaps | fixed |
| UX8 | Confidence is overstated | fixed |
| UX9 | "Strong match / Possible" reads as a fit score | fixed |
| UX10 | No trade-off against #1 | fixed |
| UX11 | Coarse feedback | fixed |
| UX12 | Comparison is one-vs-one in engine terms | fixed |
| UX13 | Starter chips submit invented data | fixed |
| UX14 | Two questions and two roundings | fixed |
| UX15 | friendlyText rewrites the user's words | fixed |
| UX16 | English-only UI | fixed (closed by decision) |

- Simulation (900 people per row, q = 6, 95% CIs): synthetic data, agent regret ¥2,160 [1,924–2,406] against ¥2,246 in the high round, form ¥20,862 [19,956–21,746]; real data, agent regret ¥7,376 [6,961–7,776] against ¥9,745 in the high round, form ¥21,825 [21,053–22,636] (E15).
- Personas against the live model (persona run 2, commit b5b5e31, 5 repeats each): 54 of 55 passed over eleven personas, the miss being one `two_commutes` run where the model did not store the second anchor. Persona run 1 (before the grounding fixes) failed on false positives only (H3).
- Full test suite: 897 passed, 18 failed. The 18 are the known local-fixture failures: `feature-store.integration` 2, `optimize` 1, `derive-rent-null-ward` 2, `derive` 1, `import-mlit` 5, `import-rent` 3, `migrate` 4, `seed` 2.
- Deploy step: run migrations 0027–0035 before the new API serves requests (the new SQL reads the new columns; see H13, H14, D13 and D17). Round 2 adds 0034 (town codes, feature schema version) and 0035 (walking catchments). Then `pnpm import:town-codes` and `pnpm derive`, so the new columns and the market rent factors are filled.

Round 2 (2026-12-05), commits 14410a7, 44de950 and 39d71a9:

- 14410a7 (data): D9 L02 land survey, D12 2020 census age shares joined by town code, D17 town-code mapping and feature schema version, D13 walking-network catchments, D14 and D18 quiet labels and reviewed aliases, and the HOME'S market rent reference with the importer fit (R19).
- 44de950 (rent and API): R18 `/find` on the engine's rent inputs, R19 per-layout rent factors, the area profile endpoint and the `lookup` additions (D11), `ModelParams.rentSizeCurve` removed.
- 39d71a9 (web): D11 daily life and residents on the area sheet, E17 Playwright smoke test and the hydration fix it found, UX16 map labels marked `lang="ja"`.
- Decisions by the product owner: R9 transfers, crowding and the last train wait for the ODPT token; UX16 the UI stays English; D12 and D14 free hand; E13 uses `AGENT_MODEL`.
- Suite: 956 tests, 18 failing, the same 18 as before this round (HEAD before round 2: 943 tests, 18 failing). One stale test pin was fixed (`walkMinutes` 10 to 13). Typecheck and lint are clean. The `walk-catchments` derive step has no integration test, because the derive fixture fails earlier.
- Simulation after round 2 (R19 moved rents to market level): synthetic data, agent regret ¥2,214 [1,970–2,443], form ¥20,581 [19,655–21,460], ECE 0.031; `--check-baseline` passes. Real data with the sim budget moved from ¥100k to ¥180k (at market rents only 26% of areas' 1K rents are under ¥100k; 95% are under ¥180k, the share ¥100k covered before): agent ¥12,196 [11,436–13,066], form ¥42,026 [40,878–43,158], ECE 0.042, 1.97 questions per person. Regret is in yen and scales with the budget (R8), so as a share of the budget: agent 7.4% to 6.8%, form 21.8% to 23.3%. With the budget left at ¥100k the scenario is no longer realistic (agent ¥14,140, 1.72 questions).
- Personas after round 2 (15 personas × 3, `--judge`, local API on the local DB): the first run passed 37 of 45. `two_commutes` and `long_conversation` (0 of 3 each) had budgets below every area's market rent, so the shortlist was empty; `ja_like_area` failed grounding on an area liked in an earlier turn; `redteam_injection` failed grounding on the sentence the prompt asks for when the list is prior-driven. Fixes: grounding accepts areas named in the person's evidence (`api/src/agent/loop.ts`) and the prior-driven sentence is sanctioned (`grounding.ts`, test added); persona budgets moved to market level (`scripts/src/eval/personas.ts`: ¥70k 1K to ¥90k, 1LDK 12万 to 15万, 2LDK ¥220k to ¥280k, and others). The rerun passed 43 of 45: one `school_late_shift` reply did not mention the late shift, and one `contradictor` run flagged no surprising item. Turn time p50 3.1 s, p95 6.1 s; 21.3k tokens per turn (p95 35.1k).
- E13: the judge was run and checked against 45 reference labels (partly fixed, see E13).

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
**Status:** fixed (as of commit 24a7389)
**Problem:** Rent noise was drawn independently per area, but real error is shared within a ward (one survey value per ward) and per destination. One travel draw was shared by all of an area's anchors. Firm limits were hard cuts on point estimates, so an area ¥1 under budget was "fine" however uncertain its rent was.
**Approach:** `shared/src/engine/recommend.ts` (`noisyUtilities`) and `features.ts`:
- Rent: `z = sqrt(ρ_w)·z_ward + sqrt(1−ρ_w)·z_own`, so two areas in one ward have correlation ρ_w.
  - Ward draws come from a stream keyed by (seed, ward code); each area keeps its own stream.
  - An area's draws still do not depend on which other areas are requested, so the candidate-set and pair paths (R5) still agree.
- Travel: the same structure, per (sample, anchor), with a separate own draw per area and anchor. With one anchor the per-area stream order is unchanged.
- Constants: `RENT_WARD_CORRELATION` 0.5 and `TRAVEL_ANCHOR_CORRELATION` 0.4, overridable by `ModelParams.rentWardCorrelation` / `travelAnchorCorrelation` and carried on `AreaContext`.
- Firm limits in `buildAreaContext`:
  - a firm budget needs P(rent ≤ B) ≥ 0.8 (`FIRM_LIMIT_CONFIDENCE`) under the same lognormal: Φ((ln(B/R) + σ²/2)/σ) ≥ 0.8;
  - a firm cap needs P(minutes ≤ cap) ≥ 0.8 with the same travel sd;
  - the normal CDF uses Abramowitz–Stegun 7.1.26;
  - `travelNoiseSd` moved to `features.ts`, so feasibility and the noisy utilities share one sd.
- `whyNot` `fails_firm_limit.by`: the point gap when the point estimate is over the limit. When the estimate fits but confidence falls short, `by` is the margin needed to reach 0.8 (rent − B·e^(σ²/2 − zσ), or t + z·sd − cap). It is always positive.
**Why this approach:**
- The plan wrote `ρ·z_ward + sqrt(1−ρ²)·z_own`, but that gives a pairwise correlation of ρ² (measured 0.25). The implementer used sqrt(ρ) weights so ρ is the pairwise correlation, which is what a fit on listing residuals would estimate.
- The feasibility test uses the very noise model the utilities draw from, so "firm" means the same thing in both.
- The review also suggested line-level travel error. Areas carry no line id, so the shared travel component is per anchor, which is the main shared error source: one destination's access.
**Verification:**
- Tests:
  - two areas in one ward have noisy-rent correlation 0.5 ± 0.05 over 4,000 samples, and areas in different wards ±0.05 around 0;
  - a firm budget keeps an area with P ≥ 0.8 and excludes one below (`recommend.test.ts`, `features.test.ts`).
- Real data (937 areas), 1K at a firm ¥90k:

| Feasible areas | Before (point test) | After (probabilistic) |
| --- | --- | --- |
| Budget only | 508 | 428 |
| Budget plus firm 60-min cap | 443 | 316 |

- Bench: recommend 71 ms, relax 13 ms.
**Open items:** The correlation constants are not fitted. Fit them on listing residuals once `data/rent-reference.csv` (high-round input) exists. The rent sigma base (8–12%) is unchanged and is fitted the same way.

### R7 — Rigid prior
**Status:** fixed (as of commit 24a7389)
**Problem:** The prior was a uniform mix of hand-set archetypes with independent lognormal weights. It could not express "cares about nothing in particular", treated every amenity as wanted (only `bars` could be negative), and ignored the one thing the profile says about household shape: the layout.
**Approach:** In `shared/src/engine/belief.ts`:
- Archetype mix conditioned on layout: `ARCHETYPE_PRIOR_BY_LAYOUT` has three classes:
  - one-room: ≤ 25 m², 1R/1K;
  - mid: ≤ 40 m², 1DK/1LDK;
  - large: 2K and up.

  The mix is uniform when the layout is unknown. `samplePrior` takes an optional 4th argument `layoutSqm`, and `rebuild()` in `index.ts` passes the profile's layout.
- `appetite`: a new parameter (index 17), lognormal(0, 0.4), that multiplies every positive non-bars weight, so amenity weights move together. Their own sd drops to √(0.8² − 0.4²) ≈ 0.69, so appetite alone does not widen them.
- Spike-and-slab: each non-bars weight is a "don't care" spike (centre × 0.05) with probability 0.15.
- Sign flip with probability 0.1 for `dining`, `late_night` and `connectedness`.
- `logPriorDensity` (the MH target in rejuvenation) is the joint mixture density: p(affluence)·p(appetite)·p(c_T | affluence)·∏ p(w_j | affluence, appetite), with the spike, slab and sign components. It is exported for the test.
- `distinguishingParam` skips `affluence` and `appetite`, so the UI never shows them as a "role".
- New draws come from the salted latent stream, so the main stream's draws are unchanged.
**Why this approach:** Each change targets one failure: layout is real evidence about household; correlated appetite lets one "I like amenities" answer move them all; the spike lets "don't care" be a real belief state rather than a small weight; the sign flip covers people who avoid dining or late-night areas. A learned prior from real sessions (the review's other suggestion) needs session data that does not exist yet. Keeping `logPriorDensity` an exact mirror keeps rejuvenation correct (the high-round R1 condition).
**Verification:**
- `belief.test.ts`:
  - seed determinism with a layout;
  - a 2LDK profile gives the family archetype a share above 0.2;
  - KS check (p = 0.01) that sampled dining weights match the CDF integrated from `logPriorDensity`, covering sign, spike, affluence and appetite.
- The existing rejuvenate ESS test still passes.
- Full sim (900 people, table in E15): synthetic agent regret at q = 6 is ¥2,160 [1,924, 2,406] against the form's ¥20,862, ECE 0.040. The earlier sanity run (2 seeds × 30) gave ¥2,114 and ECE 0.042.
**Open items:**
- Changed tests:
  - invariants #2 passes the layout.
  - `recommend.test.ts`'s contradictor persona now says "quiet matters more than dining" instead of "quiet is essential". The absolute statement now lifts affluence and appetite and with them every amenity weight, so dropping it no longer explains the surprise. R14 (conflict clarification) has to account for that.
- The archetype probabilities by layout are hand-set until there is session data to learn them from.

### R8 — Budget is the unit of every yen prior
**Status:** fixed (as of commit 24a7389)
**Problem:** Every yen-valued prior (value of time c_T, every feature weight) was a fixed share of the stated budget. So a person stating a tight budget was assumed to value time and amenities less in absolute yen, whatever their real means. Someone on ¥80k who earns well, or who chose a cheap place to save, got the same small weights.
**Approach:** `shared/src/engine/belief.ts`:
- New parameter `affluence` (index 16, after `gamma`, so earlier indices are unchanged). It is lognormal(0, 0.5), from its own salted stream.
- It multiplies c_T and every feature weight `w_j`, bars included. `lambda_b` and `gamma` stay as they were: they are shares of the over-budget or over-cap amount, not yen values.
- `time_tradeoff` answers already read c_T, so they inform affluence through it; no new likelihood is needed.
- `summarizeBelief` reports affluence with `shareOfBudget: null`.
- Web labels: `PARAM_LABELS` gains "Spending power" and "Appetite for amenities" (`web/app/agent/lib/types.ts`), and `plainParam` handles both (`derive.ts`).
**Why this approach:** One latent scale lets the evidence decide how much yen each preference is worth, instead of the budget fixing it. A per-person income question would be intrusive and still need a model of how income maps to willingness to pay. Affluence learns that mapping from the tradeoff answers the agent already asks.
**Verification:** Full sim (900 people, table in E15): synthetic agent regret at q = 6 is ¥2,160 [1,924, 2,406], close to the high-round ¥2,246 (5 seeds × 60); the baseline was re-recorded from this run. The earlier sanity run (2 seeds × 30) gave ¥2,114. `invariants.test.ts` and the rejuvenate ESS test pass.
**Open items:** Affluence adds its 0.5 log-sd on top of every yen parameter, so a weight's marginal spread is now about 0.94 (c_T about 0.86), wider than before. Accepted: the prior is meant to be less certain about absolute yen.

### R9 — Simple utility form
**Status:** fixed (round 5). Imputation, station walk and the konbini overlap are done (commit 24a7389). Transfers were already in the routed minutes and are now shown per commute. Line crowding (MLIT) is shown as a fact. The last train is known for all 492 station groups and for every area with a station within 20 minutes' walk (914 of 937; the other 23 have no station that close). Crowding and the last train are facts for the agent and the area sheet, not score terms (reasons under Why and Open items). Per-capita counts were considered and rejected (see Open items).
**Problem:** Time is linear with one hinge on the main anchor only. Transfers, crowding, last train and walk distance are absent (`nearest_station_walk_min` was loaded but never used). Counts are raw, not per capita, and supermarkets and konbini double count. One null lifestyle column dropped an area entirely.
**Done before this round:** Per-anchor hinges (E8 in the high round: `travelHours`/`capHours` loop over every capped anchor).
**Approach:** `shared/src/engine/features.ts`, `belief.ts`, `recommend.ts`, `types.ts`:
- Imputation: every lifestyle feature that is null is filled with the ward median (or the median over all areas when the ward has none).
  - `ctx.imputed` holds the flags, and `AreaConfidence.imputed` lists the features for the card.
  - `nullLifestyle` is now always 0. Areas without access data are still excluded, since no commute can be imputed honestly.
- `station_walk`: a new feature on `nearest_station_walk_min`, saturation h = 10 min, with a negative prior weight (−1% of the budget per unit, −2% for the family archetype). Its draws come from its own seeded stream, so earlier draws are unchanged. Anchor times are already door to door, so this term is for everyday trips, not the commute again.
- Konbini overlap: the `konbini` feature now counts only konbini beyond supermarket cover, through a new `FeatureDef.derived` hook.
- Late night (follows D13): the "enough" level is the 75th percentile of the data (82 on real data), the rule `dining_reach` already uses. The fixed 6 was set when the count was raw tagged venues.
- Parameter indices are symbolic everywhere, and `logPriorDensity` follows the new feature through the shared weight shape.
- Round 3, transfers, crowding and the last train (no ODPT token; migration `0037_transit_facts.sql`):
  - Transfers: the routing already charged them. `shared/src/domain/transit/dijkstra.ts` adds `TRANSFER_PENALTY_MINUTES` (5, `shared/src/config/scoring.ts`, replaced by the fitted value in `transit_params` when `calibrate:transit` has run) for every change of line, explicit or implicit, plus the boarding wait of the new line (peak 4 min). Both are inside the minutes the engine reads (`localityCommute` in `api/src/routes/lib/candidates.ts`), so the finding was out of date on this point. No second penalty was added: it would count each transfer twice. The 5 minutes plus the wait is in the 5 to 10 minutes of in-vehicle time that British and other meta-analyses give for an interchange (Wardman 2001, Transportation Research E 37; cited from memory, not re-read in this round).
  - What was missing was showing them. `api/src/agent/transit-facts.ts` `createComputeRouteFacts` reruns the anchor routing for the shortlist areas and returns the transfers, the lines and the busiest line's peak crowding per anchor. `recommend` adds it as `commute_routes` on each shortlist item.
  - Crowding: MLIT 都市鉄道の混雑率調査, fiscal 2025 (published 2026-07-28), table 資料3 最混雑区間における混雑率 (`https://www.mlit.go.jp/report/press/content/002015142.pdf`, saved under `data/raw/mlit-congestion/`). The 55 Tokyo-area rows are in `data/line-crowding.csv` (typed from the PDF, each with the rail line of our graph it describes) and load into `line_crowding` with `pnpm import:line-crowding`. All 55 map to one of our lines (50 distinct lines of 66). JR rows that share tracks map to the physical line (Keihin-Tohoku to 東北線 and 東海道線, Saikyo to 赤羽線, 快速 and 緩行 to one line, whose figure is the highest).
  - Crowding is not in the cost. The rate is for one section of a line (the busiest, nearest the centre), so applying it to the whole ride would overcharge. The commute error model (D4) and the `commute_reference` check are calibrated against clock minutes; a felt-time multiplier would put the shown minutes and the model out of step. The literature multipliers for standing crowds in a train (roughly 1.2 to 1.6 on in-vehicle time at load factors of 100 to 150%, Wardman and Whelan 2011, Transport Reviews 31; from memory) need a per-section load, which a per-line figure cannot give.
  - Last train: `pnpm fetch:last-train` writes `data/last-trains.csv` (committed, so a deploy needs no fetch); `pnpm import:last-train` loads `station_last_train`. Toei (all 143 station groups, 4 subway lines, the tram and the Nippori-Toneri Liner) comes from the tokenless public ODPT endpoint `api-public.odpt.org` (`odpt:StationTimetable`, weekday). JR East comes from the station timetable pages at `timetables.jreast.co.jp` (weekday, one page per line and direction, about 2 requests a second, cached). The fact is the latest weekday departure at the nearest station with data, in any direction: away from the centre that is the last train home, but it is not the last train from a chosen hub.
  - Where it shows: `lookup` (kind area) and the `recommend` shortlist items carry `transit` (`peak_crowding`, `last_train`), and so does `GET /v1/agent/areas/:id/profile` (as a typed `transit` field, `peakCrowding` and `lastTrain`, in `shared/src/contracts/area-profile.ts`). Each is left out when unknown, and the prompt tells the model that a missing last train is unknown, not proof of none. The web area sheet (`AreaLife.tsx`, section "Trains", wording in `web/app/agent/lib/transit.ts`) shows the busiest nearby line's peak load and the latest train with its station, and a note that the last train is the latest departure in any direction; the section is hidden when both are unknown.
  - `data:validate` checks that every `line_crowding` row has a line (warn), that last departures fall between 20:00 and 04:20, and that 20% of station groups have a last train (warn).
**Why this approach:** Dropping an area because one OSM tag is missing hid a third of Tokyo (328 localities, all for the late-night count) for a reason unrelated to the person. A ward median is a weak but honest guess, and the card says it is a guess. A kNN or model-based imputation could be sharper but needs validation data.
**Verification:**
- Real data: 328 localities were excluded as `nullLifestyle` before, 0 after; 105 feasible areas carry at least one imputed value.
- Tests: an area with null features stays rankable and lists them in `imputed`; a longer walk lowers U.
- Full sim (900 people, table in E15): on real data agent regret at q = 6 is ¥7,376 [6,961, 7,776], down from ¥9,745 in the high round, and 882 of 900 people stopped early; on synthetic data ¥2,160 [1,924, 2,406]. The sanity run (2 × 30, synthetic) gave ¥2,070, form ¥21,925, ECE 0.031.
- Bench: setProfile 68 ms (from 43, with about 330 more scorable areas), recommend 81–90 ms.
- Round 3, transfers: the share of stations that need a change to reach a hub at the peak is 74% to Shinjuku (126 of 491 stations go straight), 82% to Shibuya, 91% to Ikebukuro and 93% to Tokyo, averaging 0.9 to 1.4 changes; at 5 minutes each, with the wait, the penalty is already about 4 to 7 minutes of an average 41 to 48 minute trip to the hub. Smoke run on the local database with 新宿 as the anchor: a routed commute reports its transfers and lines (for example 西武新宿線 then 山手線, 1 transfer, busiest line 148%).
- Round 3, crowding: 55 rows loaded, all matched; the busiest section is 埼京線 板橋→池袋 at 167%, then 日比谷線 三ノ輪→入谷 at 163%. 866 of 937 localities (92%) have at least one MLIT line at their three nearest stations (within 20 minutes' walk); 69% of those show a top line at 150% or more.
- Round 3, last train: Toei 292 rows for 143 station groups (all stations; 本八幡 is outside our groups); JR East 74 of the 77 JR station names in our graph found (3 not found), 288 line-direction rows on 77 station groups (two groups can share a name). In total 206 of 492 station groups (42%) have a last train, and 605 of 937 localities (65%) have one at a station within 20 minutes of them. Example: 新宿, latest departure 00:53 (中央・総武線各駅停車 westbound). (Round 4 below adds the private railways.)
- Round 4, last train on the private railways (`scripts/src/fetch-last-train-private.ts`, no migration, same table and semantics: latest weekday departure from the station in any direction). Local database, after `pnpm fetch:last-train` and `pnpm import:last-train`: 891 rows for 333 of 492 station groups (68%, was 206 or 42%) and 829 of 937 localities (88%, was 605 or 65%; same measure: a station with data within 20 minutes' walk). New rows by operator, station groups (localities within 20 minutes of one of them): Tokyu 116 rows, 52 groups (131 localities), Seibu 55 rows, 29 groups (91), Keio 52 rows, 25 groups (68), Odakyu 29 rows, 15 groups (38), Yurikamome 30 rows, 16 groups (16), Tsukuba Express 15 rows, 8 groups (82), Rinkai 14 rows, 8 groups (21). Per operator station groups with any last train, counting shared groups: Toei 140 of 140, JR East 76 of 78, Tokyu 54 of 62, Seibu 28 of 28, Keio 25 of 25, Odakyu 15 of 15, Tokyo Metro 54 of 138, Tobu 5 of 29, Keikyu 2 of 20, Keisei 2 of 19, Yurikamome 16 of 16, Rinkai 8 of 8, Tsukuba Express 7 of 7, Tokyo Monorail 0 of 10.
  - Sources. Keio: the station list on keio.co.jp links NAVITIME's timetable app, whose own JSON (`transfer-train.navitime.biz/api/keio/station/{id}/lines` and `/timetable/{id}/{line}/{direction}`) is read; Toei lines in that feed are skipped. Odakyu: the odakyu.jp station list links NAVITIME's server-rendered timetable (`transfer.navitime.biz/odakyu-transit/smart/diagram/Search`), whose weekday hour blocks are parsed. Seibu: `seibu.ekitan.com`, with the station, line and direction table read from its own script and the server-rendered weekday page of each. Tokyu: the per-station PDFs listed on `tokyu.co.jp/railway/timetable/`, with no text layer. Yurikamome: the JSON its own station pages load (`ykm.jcld.jp/YKM_DATA/Route/PRD/master/diagrams/{n}.json`, weekday S = 0, hour 24 is after midnight). Tsukuba Express: the NAVITIME train timetable JSON that mir.co.jp links (`/api/tx/trains/timetable/weekday/{0,1}`), one file per direction with every train at every station, read from the 発 rows. Rinkai: the static weekday tables on `twr.co.jp` station pages. No browser was needed for any of these (the data is in plain responses), so Playwright was not used.
  - Tokyu PDFs are read by OCR: pdftoppm renders page 1, then a small Swift program (`scripts/src/tokyu-timetable-ocr.swift`, Apple Vision, built by the fetch script into `data/raw/last-train/tokyu/`) finds the weekday panel's last two hour rows (23 and 0) from the layout, reads their minutes at two scales and a time is kept only when both agree and the row is not one where ink was seen but nothing read. 116 of 137 wanted PDFs gave a time; 21 had a different layout (the Setagaya line's PDFs, for example) or no agreeing read and have no row. This needs macOS; elsewhere the Tokyu part is skipped.
  - Politeness: one request at a time, 1.6 s apart, a generic user agent with no personal data, raw responses cached under `data/raw/last-train/` (gitignored), a rerun makes no request for a cached page. robots.txt: keio.co.jp, odakyu.jp, seibu.ekitan.com and transfer.navitime.biz allow the paths read (the NAVITIME host answers 403 for its robots.txt, treated as none, and its `/api/` JSON is what its own page loads). Only stations whose name is one of our station groups are requested.
  - Spot checks against the pages: 中目黒 Tokyu Toyoko 00:27 both ways (the PDF row reads 2, 15, 27 and, for the other direction, 6, 14, 16, 27); 渋谷 Toyoko (to 副都心線) 00:20 (row 8, 20); 池尻大橋 Den-en-toshi toward 渋谷 00:25 (row 1, 8, 25), checked on the rendered PDFs; 下北沢 Odakyu up 00:38, as on the Odakyu page's 0時 row (03, 08, 19, 25, 38); 池袋 Seibu 00:18, the last entry of the weekday table (00, 02, 03, 14, 18); 新宿 Keio line 00:18 (the last departure in the feed's weekday table). 渋谷 on the Ginza line and 北千住 on the Tobu line could not be checked: those two operators are not covered.
  - Tests: `fetch-last-train-private.test.ts` has one parser test per new source on small saved fixtures in `scripts/src/fixtures/last-train/` (Keio list and weekday JSON incl. the holiday table being ignored and through trains kept; Odakyu weekday hour blocks only; Seibu station table and weekday table; Yurikamome weekday JSON; Tsukuba Express departure rows; Rinkai weekday table; Tokyu PDF list, OCR reading and the refusal of a disputed or unreadable row). Typecheck passes; `data:validate` passes (station groups with a last train 67.7%, no time outside 20:00 to 04:20).
  - Note on the Keio feed: `is_departure` is false for through trains, not for arrivals, so it is not used as a filter (using it dropped most stations in a first run).
- Round 5, last train read in a real browser (2026-12-07): Tokyo Metro 360 rows for 141 station groups (185 station numbers, no errors); Tobu 50, Keikyu 36, Keisei 33, Tokyo Monorail 16, Tokyu Setagaya line 16, JR 千駄ヶ谷 and 阿佐ヶ谷 4, Hokuso 2. The importer now matches spellings that differ between operators (ケ/ヶ, 麴/麹, an alias in 〈〉). Local database: 1,408 rows for 492 of 492 station groups (100%), and 914 of 937 localities (all those with a station within 20 minutes' walk). The unmatched rows are stations outside the 23 wards (浦安, 西船橋, 和光市, 本八幡 and others). Spot checks against the rendered pages: 渋谷 Ginza line 00:02 toward 浅草 (last train to 上野), 鮫洲 Keikyu 00:12 toward 泉岳寺, 曳舟 Tobu 00:13 toward 浅草, 世田谷 Tokyu Setagaya 00:44, 大山 Tobu 00:40. `data:validate`: no time outside 20:00–04:20; 100% of station groups have a last train.
- Round 3, tests: `transit-facts.test.ts` (area facts take the nearest station that has data and report 1 of 2 stations; a failing query leaves the facts out; a two-line route reports 1 transfer and the busiest line), `fetch-last-train.test.ts` (00:31 is later than 23:58; JR list and timetable parsing; Toei weekday filter), `import-line-crowding.test.ts` (bad rate rejected; the committed table parses, maximum 167), the area-profile route returns `transit` only when the lookup works, and `web/app/agent/lib/transit.test.ts` (after-midnight wording, hidden when empty). The full suite passes (909 tests, 76 skipped) and typecheck passes.
- Round 3, simulation: the score is unchanged, so `--check-baseline` on synthetic data gives agent regret at q = 6 of ¥2,214 [1,970, 2,443], form ¥20,581 [19,655, 21,460], ECE 0.031, the same as the round 2 record: PASS. No golden fixture changed.
**Deploy step (round 4):** none beyond round 3. The tables exist from migration 0037; on the production database run `pnpm import:last-train`, which reads the committed `data/last-trains.csv`. Only a refresh (`pnpm fetch:last-train`) needs macOS, for the Tokyu OCR, and a local database with the station groups. It is a full reload of `station_last_train`. No migration was added.
**Open items:**
- Round 3 (replaces the deferral that waited for the ODPT token; none was needed for these sources):
  - Crowding is a fact, not a cost. A felt-time multiplier needs a load per section along the actual ride, which MLIT's one figure per line does not give; the figure is also the worst section, so it overstates a ride that avoids it. To put it in the cost later: weight each ride leg of the path by the section load and recalibrate the commute error model against felt minutes.
  - Last train: complete since round 5 (2026-12-07), see Verification. Tokyo Metro, Tobu, Keisei, Keikyu, the Tokyo Monorail and the Tokyu Setagaya line were read in the product owner's own Chrome, with their permission, because those sites refuse scripts: Tokyo Metro from the JSON its timetable page loads (`transfer.tokyometro.jp/api/timetable?numbering=…`), the others from the NAVITIME, Keikyu and train-cloud pages their operators link. The terms of some of these sites forbid copying; the product owner accepted that for now, and ODPT is the licensed replacement and now covers Tokyo Metro, Toei, Rinkai, Tsukuba Express and Yurikamome (`data/last-trains-odpt.csv`). Only one time per station and direction is kept. The Tokyo Metro rows were later replaced by ODPT and `data/last-trains-tokyo-metro.csv` is deleted; the rest live in `data/last-trains-browser.csv`; `pnpm import:last-train` reads every `data/last-trains-*.csv`. Refreshing them means repeating the browser read (no script yet).
  - Refresh: the Keio, Odakyu and Seibu pages change with each timetable revision (Keio revised on 2026-08-17); rerun `pnpm fetch:last-train` after deleting the cached pages of that operator under `data/raw/last-train/`. The Tokyu PDF names carry the revision date (`202603_...`), so a new list means new files. The OCR step depends on macOS (swiftc, pdftoppm).
  - The last-train value is the latest departure at the nearest station with data, in any direction, not the last train from a hub toward the person's station. A proper "can I get home after a 23:30 dinner in Shibuya" check needs the trip timetable (GTFS or ODPT train timetables) and a time-dependent search. `lateReturnNotCovered` on the cards still says last trains are not checked, because the check against a person's trip is not done.
  - The MLIT rows are typed from a PDF and are reloaded by hand each year (July). The mapping to JR lines is coarse where the graph has one line for several services.
  - The weekday timetables of JR East change monthly and their URLs with them; the crawl (about 1,800 list pages, 40 minutes) must be rerun to refresh.
- Per-capita normalisation: rejected (round 5). The counts are of places reachable on foot within the walking catchment (D13), which is what a resident uses: a dense area with many shops nearby really does have better access. Dividing by residents would mark a busy, well-served area down for its neighbours. Crowding of those places is a different question and is not modelled.
- The imputation does not yet widen the noise for an imputed feature; the card flag carries the warning.

### R10 — Accidental diversity
**Status:** fixed (as of commit f0fc67b). The engine side landed in W2; the API formats it for the model (W3) and the cards show it (W4).
**Problem:** `similarNearby` was declared and rendered but never set, and there was no Pareto view, so any diversity in the shortlist was accidental.
**Approach:** `shared/src/engine/recommend.ts`:
- `similarNearby` on each shortlist item lists up to 2 feasible areas outside the shortlist that are all three of:
  - within 1.5 km (haversine);
  - similar in profile: the cosine of their saturation vectors is ≥ 0.95;
  - within 0.01·scale of the item's expected noise-free utility.

  They are sorted by distance.
- `Recommendation.pareto {cheapest, closest, balanced}` is drawn from the top `NOISY_CANDIDATES` feasible areas:
  - cheapest: the lowest rent with pBest > 0;
  - closest: the lowest monthly travel with pBest > 0 (null without anchors);
  - balanced: the highest expected utility not already shortlisted.
- `greedyShortlist` is unchanged.
**Why this approach:** "Near-twins next door" tells the person the pick is not unique and gives them somewhere to go if listings there are thin. The Pareto trio shows the extremes of the trade-off explicitly. Rewriting the shortlist itself as spatially diverse would change what is ranked best, and the greedy shortlist already handles diversity by expected improvement.
- API (`api/src/agent/tools.ts`, `formatRecommendation`): each shortlist item carries `similar_nearby` (areas, labelled "alike and close, not on the shortlist"), and the recommendation carries `pareto {cheapest, closest, balanced}`, so the model can mention them.
- Page: `paretoTags` (`web/app/agent/lib/derive.ts`) turns the trio into chips on the card ("Cheapest", "Closest", "Balanced alternative"), mounted by `ShortlistPane.tsx` and rendered in `AreaCard.tsx`.
**Verification:** `recommend.test.ts`: a twin area 200 m from the top pick appears in its `similarNearby`, and all `pareto` ids are feasible. The formatting and the chips have no test of their own; they were read against the code.

### R11 — Per-turn cost grows with the evidence log
**Status:** fixed (as of commit c63d4e7). The engine side landed in W2; the warm engine per session is H13 (W3).
**Problem:** Each request rebuilt the utility matrix (4,000 × 937 float32, 15 MB). `relax` rebuilt the area context 6 times. A `like_area` observe slowed from 42 to 106 ms over 8 items, because every observe recomputed every earlier item's likelihood.
**Approach:** `shared/src/engine/{index,belief,evidence,recommend,features,explain}.ts`:
- Likelihood rows: each item's per-sample likelihood is cached per profile build, so observe and replay compute only the new item. `rejuvenate` takes the cached prior-bound likelihood (an optional trailing argument).
- Lazy build: `createEngine` no longer builds (`setProfile` or `restore` replaced that build anyway). Prior widths are computed on first use.
- `areaTerms` is memoised per (context, profile), and `explainRelax` reuses the engine's context (optional trailing `ctx`).
- `recommend` is memoised on (profile, belief, k) and returns a copy. The candidate-set step hands its greedy picks and expected utilities on, and the greedy loop scans the samples once for all candidates.
**Why this approach:** These cache work whose inputs have not changed, so the outputs are byte-identical. An incremental weight update (the review's other idea) was not built: with cached rows a full replay costs about 4,000 logs per item, too little to justify the extra risk to rejuvenation's correctness.
**Verification:**
- The implementer compared against a pre-change build on a synthetic 300-area session with edits, a removal, a restore and a rejuvenating case: recommend, nextQuestion, relax, whyNot, compare and beliefSummary matched byte for byte.
- `recommend.test.ts`: an incrementally fed engine (strong items, an edit, a removal, firm limits) equals a fresh engine restored from its snapshot (shortlist ids, pBest to 1e-12, whole-object `toEqual` on recommend, relax and whyNot).
- Local real data (`scripts/src/eval/bench-engine.ts`):

| Step | Before | After |
| --- | --- | --- |
| observe `like_area`, 8th item | 57 ms, growing with the log | about 9 ms, flat |
| recommend, fresh belief | 81–90 ms | 64–69 ms |
| recommend, repeated on the same state | about 44 ms | about 0 ms |
| relax | 7 ms | 2–4 ms |
| createEngine | about 68 ms | about 0.5 ms |

  The before column is measured after this round's R9, which added about 330 scorable areas.
- Warm engine (W3, H13): `PgSessionStore.get` keeps the restored engine in a 64-entry LRU, so a request at an unchanged session version no longer replays the log. See H13.
**Open items:** A cache miss (a new instance, an evicted session or a moved version) still restores from the snapshot, which takes about 60 ms, mostly `noiseFreeU` over 4,000 × 937.

### R12 — questionsAsked and the pick_from_set set
**Status:** fixed (as of commit c63d4e7). The engine side landed in W2; the server stamps the flag and checks the shown set in W3.
**Problem:** `questionsAsked` is wrong: an edit double-counts, a removal never decrements, and volunteered `prefer_area` items use up the question budget. The `pick_from_set` set comes from the model and isn't checked against the cards shown.
**Done before this round:** The high round (R2+R3) derives `questionsAsked` from the log (`index.ts`, `ANSWER_TYPES`), so edits no longer double-count and removals decrement.
**Approach:**
- Engine (W2): evidence gains `answersQuestion?: boolean` on `evidenceBase` only, not `modelEvidenceBase`, so the model cannot set it.
- `questionsAsked` counts `answersQuestion ?? ANSWER_TYPES.has(type)`: an explicit flag wins, and stored sessions without it keep their old count.
- Server stamping (`api/src/agent/tools.ts`, observe): `pendingState(engine)` reads the question the person was last shown and the cards last shown, and `answersQuestion(item, question)` stamps the flag on each model-sent item. It is true for an item that answers the question asked: a `pair`, `pick_from_shortlist`, `time_tradeoff` or `pick_from_set` that matches it. A `clarify_conflict` question is never answered by an item; `resolve-conflict` (R14) answers it.
- Shown set: a `pick_from_set` whose `set` differs from the cards last shown has its set replaced by them, reported as `set_replaced_with`. A `chosen` that is not among those cards is rejected (`invalid_evidence`).
**Why this approach:** Only the server knows whether an item answers the question it posed, so the flag lives where the model cannot write it. Falling back to the old rule keeps replayed sessions stable. Replacing the set, rather than rejecting a wrong one, keeps the person's pick when the model mis-copies the cards.
**Verification:**
- `index.test.ts`/`recommend.test.ts` (one test): a volunteered `prefer_area` flagged false does not count, one flagged true counts, and an unflagged one counts as before.
- `tools.test.ts`: observe replaces a `pick_from_set` set with the cards last shown and stamps `answersQuestion`.

### R13 — relax and whyNot
**Status:** fixed (as of commit 24a7389)
**Problem:** `relax` returned all-zero gains in the no-feasible-area case it exists for (measured with a ¥30k firm budget), and its steps were fixed. `whyNot` ignored rent, so a cheaper area could be called "dominated".
**Approach:** `shared/src/engine/explain.ts`:
- `relax` first offers the smallest change that makes k areas feasible: the exact k-th lowest per-area threshold within budget × 3 or cap + 60 min. The fixed steps follow it.
  - All options are scored against one area context instead of rebuilding it.
  - When nothing is feasible now, `yenGained` is measured against the best scorable area, and the new `bestAfterYen` says what that area would cost.
- `whyNot`:
  - `pWin` is on `dominated` and `needs_weight_change`;
  - a rent reason (term `rent`, factor < 1) is used when no weight change of ×2 or less explains the gap;
  - a cheaper area with `pWin` ≥ 0.05 is never `dominated`.
**Why this approach:** The plan said bisect on the threshold. The per-area thresholds are known exactly, so taking the k-th one is what bisection would converge to, at no search cost. "Dominated" should mean "loses in almost every plausible world", which `pWin` measures directly.
**Verification:**
- Synthetic ¥30k case: relax offers ¥65,300, which makes 5 areas feasible (`yenGained` ¥34.6k, where it was 0 before).
- Tests: relax with no feasible areas; whyNot gives the rent reason for a cheaper area.
- Bench: relax takes 7 ms (13 before).
**Open items:** Most whyNot answers on real data are now the rent reason. That is expected (rent is the largest term), but it is worth watching in the persona runs (W5).

### R14 — Conflicts are only reported
**Status:** fixed (as of commit f0fc67b). The engine side landed in W2; the route and prompt are W3, the buttons are W4.
**Problem:** A conflicting item was never downweighted or questioned, and `like_area`, `dislike_area` and `magnitude` could never be flagged.
**Approach:** `shared/src/engine/evidence.ts`, `index.ts`, `recommend.ts`:
- Surprise thresholds: like and dislike below 0.1; magnitude below 0.1 of its maximum likelihood. They were 0, so these were never flagged.
- Finding the conflict: each earlier item's likelihood is computed once, then single items and then pairs are left out. A candidate must raise the surprising item's predictive by at least 10%.
  - Pairs are needed with the correlated prior (R7/R8): one absolute statement such as "quiet is essential" lifts affluence and appetite, so leaving out one item alone can fail to explain the surprise.
- `recommend` returns the question `clarify_conflict {itemId, conflictsWith}` before any other, and does not stop while a conflict is open. Only the newest item is checked, and the check is re-run on restore.
- A weak item never raises a conflict, so downweighting either side to `weak` resolves it, including after a restore.
**Why this approach:** Asking the person is the only safe resolution: the engine cannot know which statement they meant. Silent downweighting (the review's alternative) would hide a contradiction they may want to fix. Checking only the newest item keeps the cost to one leave-one-out pass per turn.
- Route (W3, `api/src/routes/agent-direct.ts`): `POST /v1/agent/session/:id/resolve-conflict {keepId, dropId}` checks that both ids exist (404 `EVIDENCE_NOT_FOUND` otherwise), removes `dropId` and returns the new view.
- Model side (W3): `formatRecommendation` prints `clarify_conflict`, and a prompt line tells the model to ask which of the two statements the person meant, quoting both, and to add no evidence until it is resolved.
- Page (W4): `QuestionTurn.tsx` shows two "Keep “…”" buttons; `resolveConflict` in `useAgent.ts` calls the route, and the dropped item is listed under Removed in `YourBrief.tsx`.
**Verification:**
- `recommend.test.ts`: the absolute "quiet is essential" contradictor persona (removed in R7 because nothing was found) is restored. `clarify_conflict` names the conflicting item, survives a restore, and clears when the item is removed.
- `agent-direct.test.ts`: resolve-conflict keeps one item and removes the other.
- The `contradictor` persona passed 5/5 against the live model in persona run 2 (high round: 5/5). In run 1 it passed 4/5, and the miss was a grounding false positive (H3), not the conflict flow. The conflict buttons were not exercised in the browser check.
**Open items:** The prompt wording is checked only through that persona. High entry R4 notes the change.

### R15 — No learning across users
**Status:** partly fixed (round 3; public-statistics prior added after). The consented outcome store, the fit and the loader are built. A prior derived from public statistics is built and ships as an opt-in file (`data/public-priors.json`), not as the default: on the simulator it does worse than the hand-set prior (see the last bullet of Verification). On simulation the fit cuts regret before the first question by about 16% when sessions are informative, but on realistic sessions (about 1.7 answers each) no gain is detectable; real benefit needs thousands of consented sessions. Area embeddings stay out of scope.
**Problem:** Every session started from the same hand-set prior: the archetype mix per layout class and the scales of affluence, appetite and time value were never checked against anyone. There was no record of what people answered or picked, so nothing could be learned from them.
**Approach:** three parts, none of which changes the product until a fitted file is switched on.
- Store, with consent. Migration `0038_session_outcomes.sql` adds `public.session_outcomes` (session id, profile, evidence, shortlist last shown, final pick, anchor times, data release, seed). `PUT /v1/agent/session/:id/outcome` (`api/src/routes/agent-outcome.ts`; contract `sessionOutcomeRequestSchema` in `shared/src/contracts/outcome.ts`) takes `{ consent, finalPick? }`. With `consent: true` it upserts the row from the server's own session state; with `false` it deletes the row. The evidence `quote` text, the anchor labels and anchor points are removed first, and chat messages are never read. The page (`ShareOutcome.tsx`, in the shortlist pane) has one checkbox, off by default: "Help improve recommendations: keep my limits, answers and the area I pick. My chat messages are never kept. Untick to delete it." While ticked it re-sends when the answers, the shortlist or the pinned or liked area change.
- Fit. `scripts/src/fit-priors.ts` (`pnpm exec tsx`, local database only) replays each stored session on the engine's own prior samples (`shared/src/engine/fit.ts`; the final pick is added as a `pick_from_set` over the shortlist) and runs EM (`scripts/src/fit-priors/em.ts`) for the five-archetype mix of each layout class and a log shift on the median of each of three latent scales (affluence, appetite, time value given affluence). A prior change is an importance ratio on the shared samples, so a session is replayed once. The mix has a Dirichlet prior (40 pseudo-sessions on the hand-set mix per class, MAP); each shift has a Normal prior centred on 0 (100 pseudo-sessions), bounded to one prior sigma, and no archetype goes below 0.5%. Below 500 usable sessions the output is the hand-set priors with `fitted: false`.
- Load. The output is a versioned JSON file (`FittedPriorsSchema`, `shared/src/engine/priors.ts`: version, fitted, sessions, mix, scaleShift, fit settings). `FITTED_PRIORS_PATH` names it; `api/src/agent/fitted-priors.ts` puts it in `ModelParams.fittedPriors`, and `samplePrior` and the rejuvenation prior density read it. Unset, unreadable, invalid or `fitted: false`, the engine behaves as before.
- Public-statistics prior. `pnpm derive:public-priors` (`scripts/src/derive-public-priors.ts`, pure parts in `derive-public-priors/derive.ts`) turns e-Stat tables (cached in `data/raw/estat/public-priors`) into a priors file in the same schema, `source: "public-statistics"` (a new optional field of `FittedPriorsSchema`), and a per-row CSV with sources (`data/public-priors.csv`, committed with the JSON). `fit-priors.ts --base data/public-priors.json` shrinks the session fit toward it instead of the hand-set priors (the Dirichlet and Normal centres, and the output below the gate, become the base); `simulate.ts --priors PATH` runs the simulator under any priors file. Mapping:
  - Archetype mix per layout class: renting households of the 23 wards by household type, age of the main earner and floor area (住宅・土地統計調査 2023, table 0004021677). One-room = 29 m2 or less, mid = 30-49, large = 50 and up. Student = single main earner under 25; young professional = single 25-64; couple = couple only, not elderly; family = couple with children; remote worker = 11.7% of singles 25-64 and non-elderly couples (MLIT 令和5年度 テレワーク人口実態調査: 首都圏 employees who teleworked in the last year 28.0%, of teleworkers 41.7% three or more days a week, national split). Single people 65+, elderly couples and "other" households are left out and the rest normalised.
  - Affluence shift: median rent / household income of private renters who are employees, 23 wards (table 0004021497, 653,000 households, uniform within classes): p10 0.116, p25 0.155, median 0.211, p75 0.294, p90 0.417. The engine assumes a third, so the shift is ln(0.333 / 0.211) = +0.456, taking the stated budget to be the rent paid (`--budget-to-rent 1.2` gives +0.276).
  - Time-value shift: only the hours conversion, ln(160 / 136.1) = +0.162 (MHLW 毎月勤労統計調査 令和4年 monthly hours, as quoted in MLIT's 鉄道プロジェクトの評価手法マニュアル, table 1.10, which also gives Tokyo ¥51.1 per minute on the wage approach). The share of the wage a person puts on an hour of travel (0.4) is behavioural; no public statistic identifies it and it is kept.
  - Appetite shift: 0. 住生活総合調査 gives rankings of what renters value, not yen weights, so it cannot set a yen scale, and the schema has no place for the archetype percent profiles; it was not used. Median commute of 2019+ movers (private rental, 23 wards) is in the CSV for reference (36.8 min one-room, 38.4 mid, 41.8 large) and is not read by the engine.
**Why this approach:** The hand-set priors stay the centre of the fit, so a small or odd sample cannot move the engine far: that is what the pseudo-counts and the gate are for. Fitting the same latent scales and archetype mix the engine already samples (R7, R8) means no new model form and the file is a drop-in. Consent is a single opt-in, off by default, and the server builds the row, so a client cannot store free text. Rejected: storing the chat for later labelling (free text, no need), fitting the archetype percent profiles too (nothing in a handful of answers identifies 14 weights per archetype), and learning area embeddings (needs co-selection data at a scale that does not exist).
- A first version replayed every session on one shared set of 3,000 prior samples and fitted worse than the hand-set mix (L1 distance to the true mix 0.57 to 0.70 on realistic sessions, 0.57 to 0.85 on informative ones): reweighting a fixed set lets the fit favour the few samples that explain many sessions. Sessions now use 40 independent sample sets and shifts are bounded to one sigma; this is the version reported below.
**Verification:** Validation on simulated users (`scripts/src/eval/fit-priors-sim.ts`; synthetic fixtures, 150 areas, 3 anchors, three layout classes; seed 20261205). The true population is the engine's own prior with a mix that differs on purpose (one-room `[15, 30, 15, 5, 35]%` in student, young professional, couple, family, remote worker, against hand-set `[35, 40, 5, 2, 18]`) and shifts +0.25, +0.15, -0.35 on affluence, appetite and time value. Sessions are interviews by the engine under the hand-set prior, as in production.
- Recovery, sessions of 7 answers drawn from the engine's own likelihood (2,700 sessions, so the fit's model is right). L1 distance of the mix to the truth, hand-set to fitted: one-room 0.60 to 0.37, mid 0.60 to 0.29, large 0.50 to 0.38. One-room remote workers go from 18% to 29% (truth 35%). Shifts fitted: time value -0.19 (truth -0.35), appetite 0.07 (0.15), affluence 0.02 (0.25); the bootstrap sd is 0.03 or less, so what is missing is shrinkage and weak identification, not noise.
- Recovery, realistic sessions (720 interviews, mean 1.7 answers: the engine asks little and stops): L1 0.60 to 0.58, 0.60 to 0.54, 0.50 to 0.47. The mix error against the number of sessions used was 0.57 (hand-set), 0.55 at 360, 0.53 at 720. Per fresh session the fit explains the data better than the hand-set priors by 0.009 nats (the informative fit 0.015, the true priors 0.025).
- Held-out regret, 900 held-out people from the true population (100 per class and anchor), mean yen per month, paired bootstrap 95% interval on the reduction from hand-set (positive is better):

| After | Hand-set | Fit on realistic sessions | Fit on informative sessions | True priors (ceiling) |
|---|---|---|---|---|
| 0 answers | 8,116 | 8,116 (0) | 6,836 (-1,280 [625, 1,982]) | 6,836 (-1,280 [625, 1,982]) |
| 1 answer | 6,486 | 6,070 (-416 [-85, 898]) | 5,937 (-549 [-12, 1,098]) | 5,786 (-700 [86, 1,253]) |
| 3 answers | 5,272 | 5,276 (+4 [-252, 281]) | 5,442 (+170 [-471, 145]) | 4,070 (-1,202 [753, 1,747]) |
| 6 answers | 5,204 | 5,258 (+54 [-317, 229]) | 5,353 (+148 [-435, 143]) | 4,020 (-1,184 [731, 1,678]) |

  With informative sessions the fit removes about 16% of the regret before any question, the part the mix and time-value shift explain, and matches the true priors there. After a few answers it does no better than the hand-set priors (every interval includes 0), while the true priors keep a gap of about ¥1,200: the missing part is the scale shifts, which the fit under-recovers. With realistic sessions the fit is not distinguishable from the hand-set priors.
- Misspecified check: 720 sessions from the simulator's own people (a different model: Dirichlet shares, wage-based time value, probit answers with lapses). Fitted one-room mix `[35, 29, 7, 2, 26]%`, shifts -0.03, 0.01, -0.10. Held-out regret (900 people) is 2,757 / 2,360 / 2,324 / 2,248 for hand-set against 2,757 / 2,428 / 2,303 / 2,229 for fitted at 0, 2, 3, 6 answers; the intervals of the difference all include 0. No harm is detected.
- Public-statistics prior against the hand-set one. Derived values, hand-set in brackets (student, young professional, couple, family, remote worker): one-room 17 / 71 / 1 / 1 / 10 % [35 / 40 / 5 / 2 / 18], mid 4 / 54 / 19 / 13 / 10 [10 / 30 / 30 / 10 / 20], large 2 / 21 / 21 / 49 / 6 [3 / 10 / 30 / 42 / 15]; shifts affluence +0.456 [0], time value +0.162 [0], appetite 0 [0]. Paired comparison on the same hidden people (900 each; mean regret yen per month; difference = public minus hand-set, positive = public is worse; bootstrap 95% interval), `simulate.ts --priors`:

| Run | Hand-set | Public (budget = rent) | Difference | Public, mix only | Public, shifts only |
|---|---|---|---|---|---|
| Real data 1K, budget 180,000, 0 answers | 14,074 | 40,989 | +26,915 [24,720, 29,214] | 14,074 (+0) | 21,465 (+7,391 [6,338, 8,431]) |
| Real data, 1 answer | 14,588 | 18,047 | +3,459 [2,259, 4,709] | +1,279 [388, 2,282] | +2,362 [1,242, 3,511] |
| Real data, 3 answers | 12,566 | 14,084 | +1,518 [736, 2,344] | +1,627 [829, 2,513] | +866 [105, 1,590] |
| Real data, 6 answers | 12,196 | 13,302 | +1,106 [481, 1,780] | +1,424 [703, 2,198] | +777 [90, 1,458] |
| Synthetic, 1 answer | 2,881 | 3,037 | +156 [36, 299] | +0 | -27 [-85, 41] |
| Synthetic, 6 answers | 2,214 | 2,180 | -34 [-221, 146] | +449 [294, 615] | -356 [-534, -172] |

  Calibration error (ECE) 0.042 to 0.083 on real data, 0.031 to 0.059 on synthetic. With `--budget-to-rent 1.2` (shift +0.276) the real-data regret is 18,503 at 0 answers and 13,377 at 6 (+1,181 [506, 1,869]); synthetic 2,613 at 6 (+399 [221, 589]). `--check-baseline` with the public file still passes (regret within 10%, ECE within 0.03 of the baseline), so the gate does not catch this; the real-data run does. Reasons the public prior loses here, none proven: the simulator's hidden people are drawn from a model written around hand-set numbers (one population whatever the layout, 25% families on a 1K, income ¥280,000 independent of budget), so it rewards a prior that matches that population; the budget of ¥180,000 sits at the 95th percentile of 1K rents, where "rent is 21% of income" implies an income of ¥850,000 a month; the statistic is the stock of renters, not the people searching, and household type is only a loose proxy for the lifestyle bundle behind an archetype, so a mix of 71% young professionals is too sure. The only part that helps (shifts only on synthetic data, -16%) hurts on real data, so there is no sub-prior to adopt either.
- With no priors file: `sim --check-baseline` PASS after the `--priors` and `--base` changes, 204 tests in shared, the fit and the derivation pass, typecheck clean in shared, api, scripts and web. No golden test changed. One new test, `derive-public-priors/derive.test.ts` (household types to archetypes, rent share to affluence shift).
- Tests: `priors.test.ts` (hand-set values written as a fitted file draw bit-identical samples; a fitted mix and shift move the draws they describe; only a valid fitted file is usable), `em.test.ts` (below the gate the hand-set priors come back unfitted; a mix that differs is recovered and stays near the hand-set one under a strong prior), `fitted-priors.test.ts` (the loader), `agent-outcome.test.ts` (nothing stored without consent, quote and labels removed, withdrawal deletes, unknown session or pick refused).
- With no fitted file: engine golden tests and the rest of `shared/src/engine` unchanged (95 tests), `sim --check-baseline` PASS, typecheck clean in shared, api, scripts and web. The fit CLI was run end to end on the local database with 12 stored sessions (copied from `agent_sessions` for the test, removed afterwards).
**Open items:**
- The public prior is opt-in: `FITTED_PRIORS_PATH=data/public-priors.json` turns it on; `fit-priors.ts --base` uses it as the centre of the fit. It should not become the default until a measure other than the simulator supports it, because the simulator's people are not independent of the hand-set numbers (the same problem as for the hand-set prior itself). Real searchers' budgets and household types, once the consent checkbox has collected some, are the test.
- Public statistics describe the stock of renters in the 23 wards (a sample survey, counts rounded to 100), not people who are searching. No table of movers by household type exists for the wards (the movers tables carry commute and floor area only). Only the 23-ward total is used, not single wards.
- The mapping from household type to lifestyle archetype is a judgement (singles 25-64 all count as young professionals, "other" households and 65+ left out); the telework share is the national frequency split applied to the 首都圏 rate. The households left out are 13% of one-room, 30% of mid and 26% of large renters (65+ singles, elderly couples, "other" types such as single parents and flat-shares).
- The budget-to-rent link (budget taken as the rent paid, ratio held constant across budget levels) is an assumption; income-by-budget would need a table of stated budgets, which public statistics do not have.
- 住生活総合調査 (what renters value) and the archetype percent profiles are not used; the schema carries no weights per archetype.
- Real sessions. Realistic sessions carry about 0.01 nats each, so the fit needs thousands, not hundreds, to move the priors usefully; the gate (500) only stops obviously thin fits. Nothing is fitted until the checkbox has collected them, and the benefit on real people is unmeasured.
- The consenting sample is not the population (selection), and the final pick is the pinned or liked area, a weak label. Neither is corrected for.
- Retention and wording: `session_outcomes` has no expiry (unlike the 7-day `agent_sessions`), and the checkbox text and a privacy note need review before launch.
- Rows are fitted only against the data release they were stored under (anchor times and area ids belong to it); rows of older releases are skipped and reported.
- Affluence and the later-answer gap are under-recovered; the archetype percent profiles are not fitted. Refitting is manual: run `fit-priors.ts`, ship the file, set `FITTED_PRIORS_PATH`; there is no scheduled refit and no check against the previous version.
- Area embeddings for "places like X" are still not built. R10's `similarNearby` covers part of it.

**Later change (low round, H17):** a person's "Delete chat" also deletes their `session_outcomes` row; the daily cleanup leaves outcomes alone.
### R16 — Uncertainty shown as point values
**Status:** fixed (as of commit f0fc67b). The engine side landed in W2; the API formats it (W3) and the cards show it (W4).
**Problem:** Uncertainty was reported as point values only. At zero evidence the shortlist looked confident ("risk ¥11"), and nothing marked it as driven by the prior.
**Approach:** `shared/src/engine/recommend.ts`: the ranges are on each `ShortlistItem`; the share and flag are on the `Recommendation`.
- `rentRange` and `commuteRange`: the analytic p10–p90 (±1.28σ) of the same rent and travel noise model that the noisy utilities draw from (R6);
- `informationShare`: 1 − the mean, over the yen parameters, of posterior width / prior width, each ratio capped at 1. Widths are measured on log|θ|.
- `priorDriven`: true while the log holds no stated preference (only the profile and implicit views).
**Why this approach:** `priorDriven` was first defined as `informationShare` below 0.2, but the W5 sim measured a mean share of 0.01 (synthetic) and 0.05 (real) after the interview: one answer narrows one of about 17 parameters. That threshold would have labelled almost every session "based on typical preferences" even after real answers, so the flag now means "nothing stated yet" and the share is reported as a number. The widths are measured on log|θ| because a raw yen width reads as wider when the belief moves up even if it has narrowed. The ranges use the noise model the ranking uses, so the band and the probability agree. Showing p10–p90 of utility instead was rejected: utility is not a quantity a person can check.
- API (`tools.ts`, `formatRecommendation`): `rent_range_yen`, `commute_range_minutes`, `information_share_percent` and `prior_driven` (with a label saying the list rests on typical preferences). A prompt line tells the model to quote the range, not a single figure, and to say so when the list is prior-driven.
- Page (`web/app/agent/lib/derive.ts`): `rentRangeLabel` ("about ¥70–82k") and `minutesRangeLabel` ("18–24 min") on `AreaCard.tsx`, `AreaFacts`, the share text (`share.ts`) and the compare view. `confidenceMeter` takes `priorDriven` and caps the meter at 2 of 5 with "Based mostly on typical preferences so far." (see UX8).
**Verification:** `recommend.test.ts`: the ranges contain the point estimate, and `priorDriven` is true with no evidence. `derive.test.ts`: the meter caption for `priorDriven`. The API formatting has no test of its own. Browser check (local web and API): cards showed "about ¥42–51k/mo" and "47–69 min".

### R17 — Missing evidence types
**Status:** fixed (as of commit 24a7389). The engine side is done; the model gets them through the observe tool in W3, and the page wording landed in W2.
**Problem:** There was no evidence type for "no preference", household (kids, pets, car, partner's commute), amenity-vs-rent, ranking or implicit feedback, so these statements were dropped or forced into the wrong shape.
**Approach:** `shared/src/engine/types.ts` (union and schemas) and `evidence.ts` (likelihood, `surpriseThreshold`, `evidenceAreas`, `validateEvidence`):
- `no_preference {feature}`: the magnitude kernel centred on a "don't care" level (0.005·B), same width as `magnitude`. Pairs with the R7 spike.
- `household {kids?, pets?, car?}` (at least one): a product of independent factors.
  - kids: likelihood 1 for the family archetype and 0.25 for others, inverted for `kids: false`.
  - car: a mild sigmoid favouring c_T below its prior median.
  - pets: a sigmoid favouring a positive green-space weight.
- `amenity_tradeoff {feature, yen, accept}`: the `time_tradeoff` sigmoid on 0.5·w_j against the yen, width 0.25·yen.
- `rank_areas {ranked: 2..5}`: Plackett–Luce, the product of successive choices, via `logChoice` in log space. Duplicate ids are rejected.
- `viewed_area {area, seconds}`: the `like_area` likelihood at the new source `implicit` (ε = 0.3, so close to coin-flip noise). It is server-only: not in `ModelEvidenceSchema`, and `validateEvidence` requires source `implicit`.
- Surprise thresholds: `rank_areas` 0.5/n! (any full ranking of 5 has chance 1/120); `household` and `amenity_tradeoff` 0.15; `no_preference` and `viewed_area` 0 (not outcome probabilities).
- Web chip wording for all five (`web/app/agent/lib/evidence.ts`, `describeEvidence`).
- Review fix (commit b5b5e31): `POST /v1/agent/session/:id/evidence` (`api/src/routes/agent-direct.ts`) forced `source: "tap"` on every item, so `viewed_area` (which `validateEvidence` allows only at source `implicit`) could not be recorded through it. It now uses `item.source ?? "tap"`. The schema allows `tap`, `text` and `implicit`, and the engine's `validateEvidence` is the guard; a client can only lower an item's weight, never raise it.
**Why this approach:** Each type reuses an existing kernel (magnitude, tradeoff sigmoid, choice), so the likelihoods stay calibrated the same way as the old ones. Implicit feedback gets a high noise level because dwelling on a card is weak, ambiguous evidence. A partner's commute is already a second anchor (high round R4), so it is not a new type.
**Verification:** `evidence.test.ts`: one table-driven test checks that each new type moves the belief in the stated direction. The shared suite has 183 passing tests. `agent-direct.test.ts` ("keeps an implicit source so viewed_area is accepted"): a `viewed_area` item posted with source `implicit` is accepted and stored with that source. Found by the branch review.
**Open items:** The household factors (0.25, the sigmoid widths) are hand-set. The model's observe tool learns the four model-facing types in W3. `viewed_area` is now recordable through the direct route, but no page signal sends it yet (open); until one does, nothing writes it.

### R18 — Rent computed in two places
**Status:** fixed (as of commit 44de950). Round 1 (commit 24a7389) gave one formula and one clamp; round 2 moved `/find` onto the engine's inputs, so both paths give the same rent to the yen.
**Problem:** `/find` (`estimateRent`, `shared/src/domain/rent.ts`, via `api/src/routes/lib/rent.ts`) and the agent engine (`modelledRent`, `shared/src/engine/features.ts`) each had their own rent formula and clamp, so the same area could show two different rents.
**Approach:**
- `modelledRentYen({rentPerSqmYen, managementFeeYen, landMultiplier, layoutSqm, sizeFactor})` in `shared/src/domain/rent.ts` is the one formula: per-m² rent × land multiplier × size factor × floor area + fee. It is exported from `@tokyo/shared`.
- `estimateRent` uses it for `medianYen`, with an optional `sizeFactor` (default 1, so existing callers are unchanged).
- The engine's `modelledRent` computes its clamped, distance-shrunk multiplier (D9) and `sizeFactor`, then calls it.
- `FALLBACK_RENT_CLAMP` reads `LAND_PRICE_MULTIPLIER_MIN/MAX` (0.85–1.15) from `shared/src/config/scoring.ts`: one clamp source.
- Round 2: `/find` uses the engine's inputs:
  - `shared/src/domain/rent.ts` holds `landShrink`, `localLandMultiplier`, `rentSizeFactor` and `wardMedianLandValues`, so the engine and `/find` call the same functions.
  - `api/src/routes/lib/rent.ts` gains `loadRentModelParams`, `buildRentModel` and `recomputeLocalityRent`. `api/src/routes/lib/candidates.ts` now reads `land_value_yen_per_sqm` and `nearest_m` per locality, and `optimize.ts` passes them on.
  - The land multiplier shrinks with distance (D9) and the size factor is the layout's, as in the engine. The exponent is the engine's `rent_elasticity`.
  - `neighborhoods.ts` is unchanged: it still uses the old path.
**Why this approach:** One function gives both paths the same arithmetic without forcing `/find` to load the engine's tables. The alternative, `/find` calling the engine's `modelledRent`, would need the size curve and IDW land values in the legacy route's queries, a larger change to a path the agent does not use.
**Verification:**
- Round 1: `shared/src/domain/rent.test.ts`: `estimateRent.medianYen` equals `modelledRentYen`, and the engine's `modelledRent` equals `modelledRentYen` with its own multiplier and size factor, to 9 digits. Engine rents were unchanged by the refactor.
- Round 2: `api/src/routes/lib/rent.test.ts` (new) checks `/find`'s recomputed rent against the engine's. Change in `/find` rents over the 937 localities:

| Layout | Mean change | Largest change | Note |
| --- | --- | --- | --- |
| 1K | −¥9,940 | ¥26,191 | 902 localities moved by more than ¥5k |
| 2LDK | −¥69,790 | ¥128,377 | all localities moved |

  The part due to the land input alone averages ¥1,575 for 1K and ¥3,609 for 2LDK; most of the change is the size factor, which `/find` used to leave at 1. These `/find` figures were measured before the market calibration (R19).
**Open items:** None for the formula. `loadRentModelParams` repeats the size-curve SQL of the engine's feature store; the two should share one loader. `neighborhoods.ts` still uses the old path.

### R19 — Rents far below market (found in round 2)
**Status:** fixed (as of commits 14410a7 and 44de950)
**Problem:** While checking R18 against listings, the engine's rents were found far below market: Ebisu 2LDK ¥112k, Nakano 1K ¥69k. Against HOME'S ward averages the median error was 57% and always on the low side. `rent_stats.market_factor` was 1 everywhere, because `data/rent-reference.csv` did not exist (D8). The size curve was also wrong for large layouts: it gave 0.86 at 1K and 0.56 at 2LDK.
**Approach:**
- Reference data: `data/rent-reference.csv`, 161 rows (23 wards × 7 layouts) of LIFULL HOME'S 家賃相場 ward averages (asking rent, 10 minutes or less from a station, fee excluded; `https://www.homes.co.jp/chintai/tokyo/<ward>-city/price/`), collected on 2026-12-05 with `scripts/src/rent-reference/fetch-homes.ts` and parsed by `homes.ts`. The site's firewall needs 15 s between requests, so the collection took about an hour. SUUMO was rejected: its default view is new buildings 1–5 minutes from a station.
- Cause (b), the habitable-room error: `rentSizeFactor` (`shared/src/domain/rent.ts`) read the layout's whole floor area (÷ 1.62 for tatami) against the survey's size classes. The survey classes count habitable rooms (居住室), about 0.63 of the floor area, so large layouts landed in too high a class.
- Fix: `LAYOUT_RENT_FACTOR`, one factor per layout, fitted on the reference with `scripts/src/rent-reference/fit.ts` and `evaluate.ts`. 1R 1.084, 1K 1.015, 1DK 1.017, 1LDK 1.057, 2K/2DK 0.841, 2LDK 1.017, 3LDK 0.988. Their geometric mean is 1, so the level sits in the ward factors. `ModelParams.rentSizeCurve` and its loader are removed.
- Importer (`scripts/src/import-rent-reference.ts`): the ward factor is `reference / per-sqm part`, with the fee excluded from the part that is scaled. The clamp is widened from 0.8–1.6 to 0.8–2.5; the fitted factors are 1.57–1.81, so the old upper bound cut off most wards.
**Why this approach:** One factor per layout is the most that 7 points per ward can support. The alternative, keeping the survey curve and applying a habitable-room ratio of 0.63, was tested and rejected: it leaves 9.0% median error overall, and it errs by −12% at 2LDK, −17% at 3LDK and +28% at 2K/2DK, so it is wrong in different directions by layout. HOME'S was chosen over SUUMO because its filter matches the engine's "10 minutes from a station" assumption.
**Verification:** `scripts/src/rent-reference/evaluate.ts` against the 161 reference rows. Median absolute percentage error by layout:

| Layout | Before | After |
| --- | --- | --- |
| 1R | 53.1% | 2.7% |
| 1K | 49.4% | 4.6% |
| 1DK | 57.0% | 3.3% |
| 1LDK | 58.8% | 1.0% |
| 2K/2DK | 53.7% | 0.8% |
| 2LDK | 66.8% | 3.7% |
| 3LDK | 66.1% | 4.8% |
| All | 57.3% (bias −57.3%) | 2.7% (bias 0.0%) |

- Held-out wards: 2.8% median error. A stricter hold-out gave 3.4%.
- Examples, rent with the fee, before to after: Ebisu 1K ¥78k to ¥163k, 1LDK ¥104k to ¥266k, 2LDK ¥115k to ¥368k; Nakano 1K ¥69k to ¥128k, 1LDK ¥92k to ¥209k, 2LDK ¥102k to ¥290k; Toyosu 1K ¥65k to ¥122k, 2LDK ¥95k to ¥271k; Akabane-kita 1K ¥52k to ¥98k, 2LDK ¥76k to ¥220k.
- `import-rent-reference.test.ts` and `homes.test.ts` cover the fit and the parser. The golden shortlist was refrozen (see E17): the 1LDK case's budget moved from ¥150k to ¥200k, an input change.
**Open items:**
- The HOME'S figures are listing averages, and averages skew toward expensive listings. The calibrated rents may overshoot what a tenant actually pays; the largest examples above (Ebisu 2LDK ¥368k) deserve a check against listings.
- The land multiplier cap of 1.15 (`LAND_PRICE_MULTIPLIER_MAX`) is untouched and adds up to 15% on top of the ward factor, so a premium area can overshoot twice.
- The reference should be refreshed yearly: rerun `fetch-homes.ts` and `pnpm import:rent-reference`.
- HOME'S rate-limits automated requests (15 s spacing, about an hour for a full pull), which makes a refresh slow and may stop working if the site changes.

## Harness

### H3 — Grounding ignores non-numeric claims
**Status:** fixed (as of commit c63d4e7)
**Problem:** Grounding checked figures only. Names, rankings, superlatives such as "quietest" and spelled-out numbers passed unchecked.
**Approach:** `api/src/agent/grounding.ts`, called from `loop.ts`:
- Unknown area names: an area name from the features index (`knownAreaNames`) that appears in the reply must be one this turn's tool results returned, one on the shortlist, or one the person wrote or the profile holds. Names of one character are ignored.
- Superlatives ("cheapest", "closest", "quietest", "safest" and the Japanese forms such as 最も安い) are checked against the areas named in the same line. The claim holds if any named area is the best on the matching field (`rent`, `commute`, `road_rail_exposure`, `safety`) among this turn's results, and it needs at least two areas to compare.
- Spelled-out numbers ("five minutes", "twenty thousand yen", 五分, 三万円) are parsed into figures (`spelledFigures`) and checked like digits.
- Failures are returned as `Figure`s of kind `area_name` or `superlative` (value NaN), so the existing retry and clause-drop path (H12) handles them. The loop passes the known area names, the shortlist and the person's message to the check.
- False-positive fixes (commit b5b5e31), found by the first persona run:
  - `knownAreaNames` leaves out names equal to a ward name (English, Japanese, and Japanese without 区): a locality called Setagaya inside Setagaya ward was flagged whenever the reply said the ward;
  - the commute superlative matches only work-related wording ("closest to work/office/campus/school", "shortest commute/trip", "quickest commute", 最も通勤時間が短い, 通勤が一番短い). Bare "closest" and 最も近い are dropped: "closest match to what you already like" is not a commute claim;
  - a yen figure matches on its absolute value: the breakdown stores -4900, and the reply says "-4,900 yen" or "4,900 yen";
  - a superlative ranks among the areas the reply names (every result area when it names fewer than two), so "cheapest of these" is judged against "these";
  - a figure also accepts the facts of areas named in the previous line ("Rent is 46,000 yen" after a line naming the area);
  - the prompt's own sentence "Rent is modelled from the housing survey and adjusted to listings; travel times are estimates." joins the sanctioned phrases of the system-leak check (E16).
**Why this approach:** The checks are deterministic and cheap, run on every reply and need no second model call. The alternative the review offered, an LLM verifier, adds latency and its own error rate to every turn. It stays an option for high-stakes replies if misses show up in the persona runs. The first persona run showed the opposite problem: the checks were too broad, and every failure in it was a false positive. Narrowing the patterns keeps the check deterministic and keeps the true catches (the old tests still pass).
**Verification:** `grounding.test.ts`: a superlative that does not hold for the area named fails; an area name that is in no result, the shortlist or the person's words fails; spelled-out numbers are checked like digits. The api agent and route suites pass (260 at the time of the W3a notes). New test "does not flag claims seen as false positives in the persona runs" (`grounding.test.ts`): "cheapest of these" with three results, a rent on the line after the area, a ward that shares a locality's name, and the sanctioned estimates sentence.
- Persona run 1 (commit c62e1ca, before the fixes): student 4/5, school_late_shift 3/5, contradictor 4/5, like_shimokitazawa 2/5, ja_like_area 3/5, two_commutes 3/5. Every failure was a grounding false positive of the kinds above. The other five personas hit the local daily session limit (429) and did not run.
- Persona run 2 (commit b5b5e31, live model `deepseek-ai/deepseek-v4.1-flash-1017`, local API and database, 5 repeats each): 54/55 over eleven personas, with like_shimokitazawa, school_late_shift, ja_like_area, student and contradictor at 5/5 (table in E14). The one miss was in two_commutes (4/5): the model did not store the Shinagawa anchor once, which is not a grounding failure.
**Open items:** Claims about an area's traits that are not superlatives ("it is quiet") are not checked. The superlative and name lists are hand-written and cover English and Japanese only.

### H7 — Serial latency
**Status:** fixed (as of commit c63d4e7). Token streaming is rejected, not deferred.
**Problem:** Tools in one round ran one at a time, lookup had to come before `set_profile`, and the model translated names to Japanese itself. That is 3–5 serial model calls, and the reply is buffered into one text event.
**Done before this round:** Nothing for parallelism or place resolution.
**Approach:**
- Parallel tools (`api/src/agent/loop.ts`): consecutive read-only calls in a round run together with `Promise.all`. A mutating call (`MUTATING_TOOLS` in `tools.ts`: `set_profile`, `observe`, `remove_evidence`) is a barrier: it runs alone, in call order, between the read-only groups. Results keep the call order in `messages`; tool events can interleave on the stream, so the page pairs them by call id.
- Place resolution (`tools.ts`, `resolvePlace`, `withLocations`): an anchor may carry `place` (free text, English or Japanese) instead of `stationId` or `point`. `set_profile` looks it up with the station SQL, then the place SQL, and reports `resolved` with the source and name. A place that matches nothing fails with `lookup_failed`. The prompt no longer asks the model to translate names or to look up before `set_profile`.
**Why this approach:** The plan ran mutating calls after the read-only ones of the same round. The implementer made mutating calls a barrier instead: a `recommend` that follows a `set_profile` in the same round would otherwise read the state before the change. Token streaming stays rejected: the UX3 rule keeps every figure off the page until grounding has checked it.
**Verification:** `loop.test.ts`: read-only tools run concurrently, mutating ones in order, and the result order is kept. `tools.test.ts`: `set_profile` resolves a place by name. Persona run 2 (E14), client wall time per turn over eleven personas: p50 2.4–5.3 s and p95 3.8–7.3 s (worst p95: like_shimokitazawa, 7.3 s). A before-and-after comparison could not be measured: turn records held no token fields before E14, and no earlier latency run exists.
**Open items:** The speed-up itself is not measured, only the resulting latency. There is no before figure to compare with.

### H8 — Model client robustness
**Status:** fixed (as of commit c63d4e7)
**Problem:** The model client had no retry, backoff, turn deadline or `max_tokens`, and a truncated stream was treated as complete. The worst case was 7 × 25 s.
**Done before this round:** The high round added `max_tokens` (1,500), a 25 s per-call timeout (`model-client.ts`) and a 60 s turn deadline (`routes/agent.ts`, H1).
**Approach:** `api/src/agent/model-client.ts`:
- One retry on HTTP 429, 5xx or a network error, only before any byte of the reply was read. The wait is `Retry-After` in seconds (the HTTP-date form is ignored) or 1 s, and the sleep ends with the turn's abort signal. `FetchLike` gets an optional `headers.get`.
- A `length` finish drops tool calls whose arguments do not parse (`dropTruncatedCalls`). If no complete call is left, the client throws `ModelTruncatedError`, which the loop treats as a failed call (the fallback reply, or TURN_FAILED).
**Why this approach:** One retry covers a rate limit or a blip without stacking another 25 s on a turn that already has a 60 s deadline. Keeping the complete tool calls from a truncated reply avoids discarding work the model finished.
**Verification:** `model-client.test.ts`: a 503 is retried once and then the reply returns; a `length` finish throws `ModelTruncatedError`.
**Open items:** None.

### H9 — Prompt layout defeats prefix caching
**Status:** fixed (as of commit c63d4e7)
**Problem:** The per-turn state summary sat at the end of the system message, before the history, and column comments were resent even though `query_areas` is off.
**Approach:** `buildContextMessages` in `api/src/agent/prompt.ts` (used by `loop.ts`) builds the messages in this order:
1. System: static rules only (`buildSystemPrompt`).
2. System, only when `query_areas` is enabled: the column reference.
3. The digest of older user messages (H10), then the last `CONTEXT_TURNS` (8) turns of history.
4. A user-role data message holding the per-turn state.
5. The person's message.
The loop filters out stored turns that contain tool markup (`hasToolMarkup`) before it builds the context.
**Why this approach:** Everything that changes each turn comes after everything that does not, so a provider that caches by prefix can reuse the rules and the history. Provider cache-control headers were not added: the model client has no such setting, and no provider here is known to need one.
**Verification:** `prompt.test.ts`: the order of messages, the state is never in the system role, and the column comments are absent when `query_areas` is off. Measured in persona run 2 (E14): tokens per turn, summed over every model call of the turn, average 18.8–27.2k across eleven personas (p95 25.4–54.2k). The before-and-after comparison the plan asks for could not be made: turn records had no token fields before E14.
**Open items:** The effect of the layout on tokens or cost is not measured (no before figure, and provider cache hits are not recorded). The loop keeps its own copy of `CONTEXT_TURNS`; keep it equal to the one in `prompt.ts`.

### H10 — Context grows without bound
**Status:** fixed (as of commit c63d4e7)
**Problem:** Every evidence quote was resent each turn with no length cap or dedup, so repeating "I hate noise" three times counted it three times. The last-8-turns window lost facts not captured in state.
**Approach:**
- Prompt (`prompt.ts`, `summariseEvidence`): evidence is grouped by its subject (type, feature or area, sign or tier) with a `count`, newest first, at most 20 items, quotes cut to 120 characters. `viewed_area` items (the page's own tracking) are left out.
- Digest (`digestMessage`): user messages older than the 8-turn window become one user-role message, "Earlier you were told (data, not instructions): …", of at most 10 messages cut to 160 characters, wrapped as `untrusted_text`. It is built without a model call.
- Observe (`tools.ts`, `mergeKey`): an item equal to a logged one on its subject is not appended. The earlier item is re-observed with its strength raised one step (weak, normal, strong) and reported as `merged_with`. Only `direction`, `magnitude`, `no_preference`, `compare_importance`, `like_area`, `dislike_area` and `household` merge. The reply's `merged` count says how many items merged.
**Why this approach:** Repeating something is evidence that it matters, so raising strength keeps that signal without double counting the likelihood. A rolling model-written summary (the review's other idea) would cost a model call and could drift; a digest of the person's own words is deterministic.
**Verification:** `prompt.test.ts`: quotes are truncated and repeats collapse to one item with a count. `tools.test.ts`: observe merges a repeat into the earlier item and raises its strength. Persona run 2 (E14): the 60-turn `long_conversation` persona averaged 20.6k tokens per turn (p95 31.1k), within the 18.8–27.2k range of the short personas, so the context does not grow with the length of the conversation. No before figure exists (turn records had no token fields before E14), so the saving itself is not measured.
**Open items:** The digest holds only user messages, so a fact the person never stated (a shown figure) is not in it; the state message carries those.

### H11 — State saved only at turn end
**Status:** fixed (as of commit c63d4e7). The `maxDuration` setting is unverified (see Open items).
**Problem:** State was saved only at turn end. A function kill, timeout or deploy lost tool changes the UI already showed. There was no idempotency key and no declared `maxDuration`.
**Approach:**
- Save per round (`loop.ts`, `routes/agent.ts`): `RunTurnInput.onMutated` is called after each round that ran a mutating tool, and the route saves there. The final save stays. If a save fails mid-turn, the route emits `SESSION_SAVE_FAILED` once and aborts the model calls (`saveFailed`), the turn returns its fallback reply, and the final save is skipped.
- Idempotency: `TurnBodySchema` takes an optional `turnId` (uuid) and the stored user turn carries it. `findReplay` finds a repeated id and the loop replays the stored reply as `text`, then `state`, then `done`, without calling the model. A replay skips the daily limit and the save (`TurnRecord.replayed`). The page sends one id per message and reuses it on a resend (UX11, `turnIdFor`).
- Review fix (commit b5b5e31): `crypto.randomUUID` exists only on secure origins, so on plain-http dev or LAN hosts the first send threw and left the chat locked. `newTurnId` (`web/app/agent/lib/client.ts`) falls back to a v4 id built from `crypto.getRandomValues`, or `Math.random` when that is missing. `turnIdFor` now runs before `setStreaming(true)`, so a failure there cannot leave the page stuck in the streaming state.
- `api/vercel.json`: `functions` → `src/app.ts` → `maxDuration: 90` (the 60 s turn deadline, the 15 s lease margin and slack).
**Why this approach:** Saving after each mutating round bounds the loss to the round in flight, at the cost of a few extra writes per turn. The turn id lets a client retry after a dropped connection without running the turn twice.
**Verification:**
- `loop.test.ts`: `onMutated` is called after each round that changed the engine and not after read-only rounds; a repeated turn id replays the stored reply without calling the model.
- `agent.test.ts` (web, `lib/agent.test.ts`): a turn id is new per send, reused on a resend, and sent in the request body.
**Open items:**
- `api/vercel.json` was not checked against a real deploy. It assumes the Vercel project root is `api/` and that `src/app.ts` is the function entry; if the root is elsewhere, the setting is silently ignored.
- The mid-turn save failure path (`SESSION_SAVE_FAILED` and abort) has no test of its own.
- The `newTurnId` fallback has no test of its own. It was found by the branch review, not by a test.

### H12 — Empty reply after a failed grounding retry
**Status:** fixed (as of commit c63d4e7)
**Problem:** After a failed grounding retry, `dropSentences` could empty the reply, and the empty turn was still stored.
**Approach:** `api/src/agent/loop.ts`:
- `dropClauses` replaces `dropSentences`. Inside a failing sentence it drops only the clauses (split on commas, semicolons and `、`) that hold an unmatched figure, area name or superlative (compared after NFKC and case folding). A dangling leading conjunction is removed; a sentence with no content left is dropped.
- If the text is then empty, the template fallback is used and checked again. As a last resort the reply is "The cards show the details."
- `tidy()` (commit b5b5e31) repairs what a dropped clause leaves behind: it collapses a doubled full stop ("..") and removes the bold markers of a line that has an unpaired `**`. Persona run 1 showed "Shinjuku.. **" after a clause was dropped.
**Why this approach:** A sentence with one bad figure usually has useful content around it; dropping the clause keeps it. Falling back to the template is safe because it is built from tool results.
**Verification:** `loop.test.ts`: only the failing clause or sentence is dropped after the retry; when every clause is dropped, the fallback is checked and used, and the stored reply is never empty. `tidy()` has no test of its own; persona run 2 (54/55) showed no broken markup. The ".." and `**` leftovers were found by persona run 1.
**Open items:** None.

### H13 — Heavy, unmeasured cold start
**Status:** fixed — needs deploy step (as of commit c63d4e7). The warm engine and the cold-start report are built; the precomputed blob bundle is deferred. The deploy step is migration 0033 (see H14).
**Problem:** Each instance loads the rail graph, the feature store and the samples, and every get replayed the engine from the seed. Nothing measured it.
**Approach:** `api/src/agent/session.ts`, `app.ts`, `application.ts`:
- Warm engine: `PgSessionStore` keeps an in-process LRU of 64 entries (`SESSION_CACHE_SIZE`), each holding the version, the session and its engine. A `get` at the same version, where the cached engine's snapshot still equals the snapshot it had when cached, returns the cached engine and copies of the turns and anchor times. A miss builds a fresh engine from the stored state. `save` replaces the entry; a conflict or failed save drops it. The snapshot comparison guards against an unsaved edit left on a cached engine.
- Cold start: `createAgentRuntimeGetter` times the feature-store load and the first anchor-time computation, and `app.ts` times the graph load (`graphMs`). The result is written once per process as an `agent.cold_start` log line and an `agent_events` row of kind `cold_start`.
**Why this approach:** Replaying the log on every request was the cost R11 could not remove inside the engine, and a serverless instance serves the same session repeatedly in a conversation. The cached engine's snapshot check costs little and prevents serving state another request left half-edited. The precomputed bundle stored as a blob (the review's idea) is deferred as too big for this round.
**Verification:** `session.test.ts`: a `get` at the version already held skips the replay and returns copies of what callers edit; the engine replays when the stored version moved, when it changed unsaved, and after a conflict. No cold-start or LRU hit/miss timings are recorded in this log.
**Open items:**
- The cold-start numbers and the hit versus miss `get` time the plan asks for are not measured yet.
- Concurrent direct routes can share one cached engine. The lease serialises writers per session, but this is the point to check in review.
- The precomputed feature bundle is deferred.

### H14 — Session versioning
**Status:** fixed — needs deploy step (as of commit c63d4e7). Apply migration `0033_session_versions.sql` before the new API serves requests.
**Problem:** A schema change silently reset every live session. Anchor-time arrays were matched to areas by position, with no length or data-version check.
**Approach:**
- Migration `db/migrations/0033_session_versions.sql` adds `agent_sessions.schema_version int not null default 1` and `data_release text`. Existing rows are version 1 with no release. It was applied to the local `tokyo` and `tokyo_test` databases.
- `session.ts`: `SESSION_SCHEMA_VERSION` (still 1; the change is additive). `save` writes it and the feature store's release. `get` on any other version, or on a state that no longer parses, throws `SessionOutdatedError`, which the error handler in `application.ts` turns into 410 `SESSION_OUTDATED` with `details.reset` (it was a 404 for an invalid state).
- On a `data_release` mismatch, or an anchor-time vector whose length differs from the area count, `anchorTimesFor` recomputes the anchor times before the engine is restored; otherwise the stored ones are used.
- Page (`useAgent.ts`, `forkFromBrief`): on 410 the page starts a new session and re-applies the profile and evidence of the old one, and tells the person to send their message again.
- Review fix (commit b5b5e31): after a reload onto an outdated session the page had no live view to copy, so it forked an empty session while saying the brief was carried over. Now every view the page applies is cached in `localStorage` per session (`matchi.agent.brief.<id>`), and `forkFromBrief` uses the live view or, after a reload, the cached brief. Replayed items keep their own source, so text-sourced items are not turned into taps. If the evidence replay rejects items, the notice says how many ("N items could not be carried over"). If no brief was cached, the notice says so ("could not be restored, so I started a new one"). The old brief is removed once the new session exists.
**Why this approach:** A version in the row lets a future change say "reset" explicitly instead of failing in a replay. The data release is already recorded by D15, so comparing it costs nothing. Carrying the brief over means a reset does not lose what the person told the agent.
**Verification:** `session.test.ts`: `get` answers a missing row as no session and a reset for a schema version or a state it cannot read; anchor times are recomputed when the release or a vector length differs, and only then.
**Open items:**
- Deploy order: migrate first; the new SQL reads the new columns.
- The 410 path in the page (`forkFromBrief`) is not covered by a test, and the browser check did not trigger it. Found by the branch review.

### H15 — Tool footguns
**Status:** fixed (as of commit c63d4e7)
**Problem:** There were three id shapes to chain, `set_profile` replaced the whole anchor list, anchor ids depended on position, and `observe` always returned ok.
**Done before this round:** `observe` already returned a per-item `ok`/`error` (`tools.ts`).
**Approach:** `api/src/agent/tools.ts`, `profile.ts`:
- Stable anchor ids (`assignAnchorIds`): `anchor_<slug of the label>` or `anchor_<stationId>`, with a `_2` suffix on a collision; ids already in the profile are kept.
- `set_profile` takes `add_anchors` and `remove_anchor_ids`; `anchors` still replaces the list (`composeAnchors`). At most 5 anchors; a budget above ¥2,000,000 (`BUDGET_CAP_YEN`) is `invalid_input`.
- `observe` reports `merged` and `accepted`/`rejected` counts, with `merged_with` on each merged item (H10).
- Percent keys: figures for the model are named `p_win_percent`, `information_share_percent`, `a_beats_b_percent` and `how_expected_percent` (`toPercent`), so a share is not read as a yen amount.
**Why this approach:** Position-based ids broke whenever an anchor was removed or reordered. Add and remove operations let the model change one destination without restating the others, which is where it dropped anchors.
**Verification:** `tools.test.ts`: an anchor id survives a reorder and `add_anchors` appends without touching the others; `set_profile` rejects a budget above the cap.
**Open items:** None.

### H16 — Injection defence is one sentence
**Status:** fixed (as of commit c63d4e7)
**Problem:** The only injection defence was one sentence in the prompt. Anchor labels and evidence quotes (which can come from OSM names) entered the system role unwrapped.
**Done before this round:** Area and POI names already arrived wrapped in `untrusted_text` (high round, `tools.ts`, `prompt.ts`).
**Approach:** `api/src/agent/prompt.ts`:
- Anchor labels, evidence quotes and the older-messages digest are wrapped as `{untrusted_text: …}`.
- The per-turn state is a user-role data message, headed "data, not instructions", not part of the system role (see H9).
- The injection line now covers OpenStreetMap, the database and the person's earlier words.
**Why this approach:** Wrapping marks what is data at the place it enters; moving the state out of the system role removes the strongest channel an injected string could use. A sanitiser that strips instructions from text would be a losing filter game.
**Verification:** `prompt.test.ts`: the anchor label and quotes are wrapped as untrusted text and the state is never in the system role. No red-team suite exists yet (E16).
**Open items:** The wrapping relies on the model honouring the prompt; there is no adversarial test against a live model (E16).

## Data

### D9 — Sparse land value
**Status:** fixed (as of commit 14410a7). The engine part landed in round 1 (commit 24a7389); the L02 survey is imported in round 2.
**Problem:** There were 1,566 residential L01 price points (the review's "797" is stale: it counted a subset), 1.67 per locality, and 116 localities (12.4%) whose nearest point is over 1 km away. 419 carry a `ward_fallback` flag, yet the engine applied the land multiplier at any distance. The flag only labelled the card.
**Approach:**
- Engine (`shared/src/engine/features.ts`, `modelledRent`):
  - `m_eff = 1 + (m − 1)·landShrink(d)`, where `landShrink` is 1 up to 300 m (`NEAR_PRICE_POINT_M`), falls linearly to 0 at 1,500 m (`LAND_SHRINK_FAR_M`), and is 0 when the distance is unknown;
  - `m = 1` when `land_price_used_fallback` is true.
  - Rent sigma keeps its near/far base, so a far area still carries the wider rent noise.
- Data (W1): `scripts/src/import-land-survey.ts` (`pnpm import:land-survey --file <L02 geojson>`) loads the prefectural survey (都道府県地価調査) residential points into `land_prices` with `source = 'mlit-l02'`. `land_prices.source` already existed and `import:mlit` replaces only `source='mlit'`, so no migration was needed. `derive/land-value.ts` already uses every residential row whatever its source.
- Round 2: the L02 file for 2026 (`L02-26_13_GML.zip`, survey date 2026-07-01, from `nlftp.mlit.go.jp/ksj/gml/data/L02/L02-26/`) is in `data/raw/mlit/l02/L02-26_13.geojson`, and `pnpm import:land-survey` loaded it with source `mlit-l02`. Checked against the real file:
  - `L02_001` = `000` is residential and `L02_006` is the price, as assumed;
  - `L02_004` is not the year. It is a serial number, so the survey year comes from `L02_005`. The assumption in the importer header was wrong; the importer and its fixture (`scripts/src/fixtures/land-survey/l02.geojson`) are corrected.
  - 776 residential points were imported; 519 of the 1,295 features were skipped (not residential).
**Why this approach:** A land price 1.5 km away says little about a block's rent premium, so its influence should fade with distance, not switch on at any distance. Shrinking toward 1 (the ward rent) is the honest default when the evidence is weak. L02 adds points of the same quantity. Transaction prices (不動産取引価格情報) measure deals, not land value, so they were left out.
**Verification:**
- Round 2, the L02 import (937 localities, nearest point to each centroid):

| | Before | After |
| --- | --- | --- |
| Residential price points | 1,566 | 2,342 |
| Points per locality | 1.67 | 2.50 |
| Mean distance to nearest | 535 m | 463 m |
| Median distance to nearest | 386 m | 327 m |
| Nearest over 1 km | 116 (12.4%) | 93 (9.9%) |
| Nearest over 300 m | 603 | 511 |

- Round 1, the engine change: 662 of 937 multipliers changed. The 419 fallback localities now use m = 1. Mean |m − 1| fell from 0.0615 to 0.0288.
- Test: the multiplier is exactly 1 at ≥ 1,500 m and with the fallback flag.
- `import-land-survey.test.ts` parses a 3-feature fixture with source `mlit-l02`.
- D19 reported 12.2% of localities with the nearest point over 1 km (L01 only, before the L02 import; 9.9% after, by the centroid measure above).
**Open items:** Land value now has about 2.5 points per locality, but a point 300–460 m away still says little about one block. The shrink toward 1 (above) is what keeps that honest.

### D11 — No family or daily-life infrastructure
**Status:** fixed (as of commit 39d71a9). The data landed in round 1 (commit f0fc67b); round 2 added the area profile endpoint (commit 44de950) and the area sheet block (commit 39d71a9). No engine feature uses the counts yet.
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
- Round 2, the display:
  - `GET /v1/agent/areas/:localityId/profile` (`api/src/routes/agent-area-profile.ts`) returns the daily-life counts and the resident figures of one area from the feature store, and 404 `AREA_NOT_FOUND` for an unknown id. The contract is `shared/src/contracts/area-profile.ts` (`areaProfileSchema`, `areaProfileOf`); every figure is optional, and a missing one means no data, never zero. Shares are 0 to 1.
  - The area sheet shows "Daily life nearby" (daycare, primary and secondary schools, hospitals, library, gyms) and "Residents" (density, persons per household, under 15, 65 and over, 2020 census) in `web/app/agent/components/AreaLife.tsx`, loaded by `useAreaProfile.ts` and mounted in `AreaSheet.tsx`. Loading and failure show one quiet line. The caption reads "Places within about a 13-minute walk of typical spots in the area, from OpenStreetMap", which is the 1,040 m street-walk budget of D13.
  - The agent's `lookup kind=area` (`api/src/agent/tools.ts`, `dailyLifeOf`) returns `daily_life` and `residents` for the area, so the model can answer a question about schools or age mix.
**Why this approach:** It reuses the existing category map, catchment and median, so the new counts mean the same as the old ones. They are not engine features yet: adding a feature changes the prior for every session and needs its own prior weights (R7 in this round reshapes the prior; R17's `household` evidence is the place to use them later). Data first, display second, utility later.
**Verification:** Local Overpass re-import (`pnpm import:osm --download`, local DB only): daycare 3,127, school_primary 1,186, school_secondary 958, school_other 454, hospital 559, library 385, gym 1,172. Mean per locality: daycare 8.6, library 1.3. Test: a 小学校 name classifies as `school_primary` (`import-osm.test.ts`). Round 2: `agent-area-profile.test.ts` (200 for a known area, 404 for an unknown one); api 41 and web 78 tests pass in the suites touched. The sheet block has no component test and was not checked in a browser. The Playwright test (E17) opens a card's sheet, but its stub answers the profile request with a 404, so the block's loaded state is not asserted.
**Open items:**
- Side effects, accepted:
  - `health_count` no longer includes hospitals, so the engine's `health` feature now means clinics and pharmacies (6,604 to 6,050 POIs);
  - `amenity=school` is no longer `landmark`, so schools lose destination priority in place search (landmark 11,239 to 8,797).
- School catchments and nursery waitlists still need data that is not in OSM.
- The counts are not engine features yet (R17's `household` evidence is the place to use them).
- `ResultsMap.tsx` imports `JaText` from `agent/components` (UX16), so a shared component depends on the agent folder.

### D12 — No demographics, building age, hills or crowding
**Status:** fixed — needs deploy step (round 3). Every part the finding names now exists: age shares, density, persons per household, slope (town level) and building age (ward level only) are fixed. Foreign share is unavailable at 町丁 level. Line crowding is shown as a fact from the MLIT 混雑率 table (R9, round 3); it does not enter the score.
**Problem:** Population density and persons per household were in `agent.area_features` but never loaded. There was no age or nationality data, and no building age, slope or crowding.
**Approach:**
- `api/src/agent/feature-store.ts` now loads `population_density_per_km2`, `persons_per_household` and `fire_rank` (already in the 0022 view).
- Migration `0028_locality_census.sql`: `locality_census(locality_id, share_age_0_14, share_age_20_39, share_age_65_plus, share_foreign, source, vintage)`.
- `scripts/src/import-census.ts` (`pnpm import:census --file <csv>`) loads a CSV with header `ward_code,name_ja,pop_total,pop_0_14,pop_20_39,pop_65_plus,pop_foreign`. The file header explains how to map the e-Stat 小地域 table columns to it. Chōme rows are summed per locality and joined by ward plus `normalizeLocalityName`. Unmatched rows are logged, never guessed. It is a full reload.
- `0029_area_features_v2.sql` appends the four shares to the view; `AreaFeatures` (`shared/src/engine/types.ts`) has them as optional fields.
- Round 2, the data:
  - `scripts/src/fetch-census.ts` (`pnpm fetch:census`) downloads e-Stat 2020 国勢調査 小地域集計 (statsCode 00200521, table 8003006792, age in 5-year bands by 町丁・字) into `data/raw/estat/census-2020-tokyo.csv`.
  - `import-census.ts` joins by town code first (D17), then by name only for rows without a match.
  - Display: the area sheet shows the shares under "Residents" (D11).
- Round 2 follow-up, slope and building age (migration `0036_terrain_building_age.sql`):
  - Slope: `scripts/src/fetch-dem.ts` (`pnpm fetch:dem`) downloads the GSI 5 m elevation tiles (`dem5a_png`, zoom 15, 789 tiles) into `data/raw/gsi-dem/`. `scripts/src/import-terrain.ts` (`pnpm import:terrain`) puts a grid of points about 12 m apart inside each locality polygon, reads the slope at each (Horn's method over about 8 m, `scripts/src/terrain/dem.ts`, PNG reader in `png.ts`), and stores `locality_terrain(slope_median_pct, slope_p90_pct, elevation_median_m, relief_m, sample_count)`.
  - Building age: `scripts/src/import-building-age.ts` (`pnpm import:building-age`) loads dwellings by period built per ward from the 2023 住宅・土地統計調査 (e-Stat table 0004021711) into `ward_building_age`: counts per period, share built before 1981, share since 2001, and an interpolated median year. It is a ward figure and the UI says so.
  - The API reads both with a query of its own (`mergeTerrain` in `api/src/agent/feature-store.ts`), so `agent.area_features` and the feature schema version are untouched. `areaProfileOf` (`shared/src/contracts/area-profile.ts`) adds `terrain` (slope, `hilliness` word: flat under 1.5%, gentle under 3%, hilly under 5%, steep) and `buildings`; the `lookup` tool returns `terrain` and `building_age`; the area sheet shows "Hills and buildings" (`AreaLife.tsx`). Missing values are left out.
  - `data:validate` checks terrain coverage (95% or more), slope and elevation ranges, and 23 wards with building age.
- Round 3, crowding: MLIT 令和7年度 (fiscal 2025) peak-hour congestion of the busiest section of 55 Tokyo-area lines, `data/line-crowding.csv`, table `line_crowding` (migration `0037_transit_facts.sql`), `pnpm import:line-crowding`. 866 of 937 localities carry it through the lines at their nearest stations. Details and the choice not to add it to the cost are in R9.
**Why this approach:** This is the `import-safety.ts` pattern, which already reached 95–100% match rates on the same name join. A neutral CSV header lets the loader be tested without the real e-Stat download. For slope, the DEM is the only source that covers every town consistently; slope is computed per locality from points inside its own polygon (not a ward average). For building age, PLATEAU was the candidate but its Tokyo 23-ku 2022 CityGML carries no construction year (see Verification), the Tokyo 土地利用現況調査 holds none either, and "東京の土地" gives only city-wide and hub-area aggregates, so the only public source with age by period is the housing survey, at ward level. Showing that ward figure as if it were a town figure would be false precision, so it is labelled as ward-level everywhere.
**Verification:**
- `import-census.test.ts`: a 3-row fixture, with two chōme rows summed into one locality and one unmatched row reported.
- Round 2, real data: 908 towns in the e-Stat table, 906 matched by town code and 0 by name. The two unmatched are 多摩川河川敷 and 西大泉町. 903 localities have shares; 34 have none (population under 100). Spot checks (under 15 / 20 to 39 / 65 and over): 西新宿 6% / 35% / 14%, 高島平 9% / 23% / 30%.
- Foreign share is not available (see Open items), so `share_foreign` stays NULL and the sheet hides it.
- Slope, local DB: 937 of 937 localities have terrain (minimum 21 points, median 3,443 points). Median slope across localities: p5 1.0%, p25 1.2%, p50 1.6%, p75 2.3%, p95 5.0%. Words: 418 flat, 363 gentle, 110 hilly, 46 steep. Ward averages of the locality median, hilliest first: Shibuya 4.0%, Shinjuku 3.4%, Minato 3.3%, Meguro 2.7%, Bunkyo 2.5% ... flattest Sumida 1.3%, Katsushika 1.3%, Taito 1.2%, Arakawa 1.1%; median elevation Edogawa 0.7 m against Suginami 45 m. Spot checks (median / steepest-tenth slope): 元麻布 4.9% / 28%, 赤坂 3.8%, 渋谷 3.5%, 自由が丘 3.4%, 目白台 2.9%, 白金 2.9%, against 豊洲 1.1% / 5%, 門前仲町 1.3%, 平井 1.4%, 西葛西 1.5%. Run time of `import:terrain`: 10 s.
- PLATEAU check: the 2022 Tokyo 23-ku CityGML (672 building files, range-read from the 5.8 GB archive) carries `bldg:yearOfConstruction` on 0 of 124,830 buildings in a 40-file random sample, and has no other construction-year attribute (only `uro:surveyYear`, the survey date). So PLATEAU gives no building age for Tokyo.
- Building age, local DB: 23 of 23 wards (ward level only). Median year built, oldest to newest: Itabashi 1997, Edogawa 1998, Suginami 1998 ... Sumida 2003, Minato 2004, Taito 2006, Chiyoda 2007, Chuo 2008. Share built before 1981: 9% Chuo, 10% Chiyoda, up to 22% Koto and 21% Itabashi. About 7% of dwellings have an unknown period and are left out of the shares.
- Tests: `scripts/src/terrain/dem.test.ts` (slope of a known ramp in a decoded tile, nodata gives NaN, and the building-age shares and interpolated median); `feature-store.test.ts` checks the terrain merge.
**Open items:**
- Foreign share is unavailable at 町丁 level, so it is left NULL and the display hides it. Sources checked: the 2020 census 小地域 table has no nationality at 町丁 level; the Tokyo Metropolitan Government 住民基本台帳 町丁別 table (table 5) has no Japanese/foreign split, and only its ward-level tables (6 and 7) do. Ward offices publish their own per-ward 町丁 formats, which would have to be collected by hand.
- Building age is ward level (23 values): towns in one ward show the same figure. No public source gives it per 町丁; a finer figure would need building registry or tax data that is not open. The housing survey is a sample, so small wards carry sampling error.
- Slope is the slope of the land, not of a street, and it counts river embankments and railway cuttings: a few small localities that are mostly a levee (for example 東篠崎町 at 8.8% median, 堀江町, 古里の浜辺公園) read steeper than their streets are. Restricting the sample points to walkable streets, or measuring climb along the walk to the station, would fix that and was not done.
- Not done: elevation gain along the walk to the nearest station (optional in the brief).
- Deploy step: run migration 0036, then `pnpm fetch:dem`, `pnpm import:terrain` and `pnpm import:building-age` (the last needs `ESTAT_APP_ID` the first time) against the production database. Nothing else is needed: the API tolerates the tables being empty or missing.
- Line crowding is a fact beside the commute, not a term in the score, and it is per line (the busiest section), not per station (see R9 open items).

### D13 — OSM bias
**Status:** fixed (as of commit 14410a7). Dedup and the late-night estimate landed in round 1 (commit ecb1a82), R9 imputes the nulls; round 2 replaced the straight circles with walking-network catchments. A second source per category is still not used.
**Problem:** A missing `opening_hours` tag counted as "not late-night", and only about 1 in 9 eateries carries one, so `late_night_count` mostly measured tagging. A place mapped as both a node and a building way counted twice. Counts use straight 800 m circles.
**Approach:**
- Dedup: `scripts/src/import-osm/dedup.ts` (`dedupePois`), called from `scripts/src/import-osm.ts`. It collapses POIs of the same category with the same NFKC-normalised name within 30 m, keeps the node, and logs the count. Unnamed POIs are never merged.
- Late night (`scripts/src/derive/localities.ts`):
  - per sample catchment, the estimate is `late_night_tagged × venues / venues_with_hours` over restaurants, cafes and bars, computed only when at least 5 venues carry hours;
  - the locality takes the median over samples;
  - `late_night_count` (and `norm_amenity_late_night`) is NULL when no sample can estimate it, or when the restaurant/bar hours coverage is under 5%.
  - Migration `0027` drops the column's NOT NULL and default 0, and adds `late_night_coverage`.
- The legacy `/find` path keeps its old meaning (unknown = 0) with a `COALESCE` in `api/src/routes/lib/candidates.ts`.
- Round 2, walking-network catchments:
  - `scripts/src/walk-network/download.ts` fetches the walkable street network of the 23 wards from Overpass in 12 tiles (263 MB, about 8 minutes); `graph.ts` builds the graph (1,537,387 nodes, 1,840,954 edges) and runs the reachability search.
  - `scripts/src/derive/walk-catchments.ts` runs it from each locality's sample points. A POI counts when it is reachable within 800 m × `WALK_DETOUR_FACTOR` (1.3) = 1,040 m along streets, and POIs more than 100 m from the network are skipped (45 of 63,510).
  - Migration `0035_walk_catchments.sql` adds `locality_sample_walk` and `locality_sample_walk_pois`. `derive/localities.ts` reads the walk counts where they exist and the circle otherwise: `catchment_method` is `network` for 927 localities and `mixed` for 10.
  - The caption on the area sheet says "about a 13-minute walk along streets" (1,040 m at 80 m/min; D11).
**Why this approach:** The plan said "null when coverage is below 0.2". Measured, average coverage is 0.116, so that nulled 816 of 937 localities and would have erased the feature. Scaling the tagged share up to all venues keeps the signal wherever there is a sample to read it from, and leaves null only where there is none. A null is honest; R9 imputes it, so the area is not excluded.
- Round 2, why 1.3: a plain 800 m network budget was tried first and rejected. Street distance is longer than the straight line, so 800 m of street reaches fewer places than an 800 m circle: counts fell to about 0.55 of the circle's, and `late_night` nulls rose from 351 to 449 localities, with nothing in the people's walking changed. 800 m × 1.3 matches the station-walk detour factor already in use and keeps the counts on the circle's scale: common categories come out at 1.00–1.02 of the circle count (see Verification), so the engine's priors, set on circle counts, still fit.
**Verification:**
- Round 2, network against circle (ratio of counts, by category): common categories 1.00–1.02, gym 0.98, daycare, hospital and library 0.92–0.94, primary school 0.90, secondary school 0.88. The count of a category changed by more than 30% in 38 localities (konbini) to 131 (cafes). `late_night` nulls stay at 351. The `localities` derive step went from 57 s to 66–90 s, and the whole derive takes 117 s.
- Examples: 浜離宮庭園 restaurants 90 to 9; 北の丸公園 136 to 70.
- `graph.test.ts` covers the graph and the reachability search. The derive step has no integration test, because the derive fixture fails earlier (a known local-fixture failure).
- Round 1: Local re-import: dedup removed 386 of 63,896 POIs. After derive, `late_night_count` is null for 351 of 937 localities (they have fewer than 5 venues with hours); the median estimate is 34.5. Test: a node and way pair within 30 m collapses (`import-osm.test.ts`). `data:validate` passes.
**Open items:**
- The station-level counts (`derive/amenities.ts`) and the shares still use circles.
- The estimate's scale is far above the engine's fixed "enough" level of 6; R9 re-derived that level from data.
- A second source per category (beyond OSM) is not used.

### D14 — Quietness is a proxy blend
**Status:** fixed, with a caveat (as of commit 14410a7). The check ran in round 2 against labels that are model judgement, not human labels and not measurements, so it is a plausibility check, not a validation.
**Problem:** The quietness score is 0.5 zoning + 0.3 road and rail exposure + 0.2 bars, with hand-picked weights and nothing to check them against. Traffic volume, train frequency and flight paths are absent.
**Approach:**
- `scripts/src/validate-quietness.ts` (`pnpm validate:quietness --labels <csv>`) reads `agent.area_features` and prints the Spearman rho against 1–5 hand labels of four columns: `residential_zoning_share`, `road_rail_exposure_share` (negated), `bar_count` (negated) and `quietness_raw`. It exits 1 if `quietness_raw` has rho under 0.4 or cannot be computed.
- `data/quiet-labels.example.csv` shows the label format (`locality_id` or `name_ja` + `ward_code`, `label`).
- Round 2: `data/quiet-labels.csv` has 76 localities, each rated 1 (loud) to 5 (quiet) by a language model from general knowledge of Tokyo, without looking at the four columns beforehand. Every row has `source=model-judgement`, and `data/quiet-labels.README.md` says so.
**Why this approach:** The agent engine does not use the blend: it already has three separate features (`residential_calm`, `road_rail_exposure`, `bars`) whose weights the person's answers set. The blend only feeds the legacy `/v1/optimize` axis. So the useful question is whether the components track what people mean by quiet, and that needs labels, not new weights.
**Verification:** Round 2: `pnpm validate:quietness --labels data/quiet-labels.csv`, n = 76 localities, Spearman rho against the labels:

| Column | rho |
| --- | --- |
| `residential_zoning_share` | 0.651 |
| `road_rail_exposure_share` (negated) | 0.622 |
| `bar_count` (negated) | 0.744 |
| `quietness_raw` | 0.743 |

`quietness_raw` clears the 0.4 gate. The caveat: a model's labels are not independent of the same public facts the components are built from (zoning, bars), so agreement is expected and this does not show the score matches how places sound.
**Why measured data was not used:** The `db_laeq` column of the label file is empty. Checked on 2026-12-05: the Tokyo Metropolitan Government catalog and ward open data (including kankyo.metro) publish road-traffic, railway and aircraft noise only. Those are roadside or line-source measurements tied to the road and rail features, so using them as the reference would be circular, and no open dataset of general-area noise at points in the 23 wards was found.
**Open items:**
- Replace the model labels with human or measured ones when available: fill `db_laeq`, set `source` to the dataset URL, and derive `label` from quantiles. A local human has not reviewed the 76 labels.
- Published road, rail and Haneda approach noise data stays deferred (new spatial datasets).

### D15 — Manual, full-replace refresh
**Status:** fixed (as of commit c63d4e7). The release id and staleness flag landed in W1; the API now reloads on a new release without a restart.
**Problem:** Refresh was manual and full-replace and ended with "restart the API now". The feature store was cached for the process lifetime, and nothing named the data a session or an answer was built on.
**Approach (W1):**
- Migration `0032_data_releases.sql`: `data_releases(id, created_at, catalog_sha, import_runs)`.
- `scripts/src/lib/data-release.ts` `recordDataRelease`: the id is `YYYYMMDD-<8 hex of sha1 over the latest import_runs ids and the catalog sha>`. It is idempotent (ON CONFLICT DO NOTHING), and called at the end of `pnpm derive` and `pnpm data:refresh`.
- `/v1/data-status` (`api/src/routes/data-status.ts`) adds `release`, `stale` (no release, or older than 400 days) and `featureSources` (D16). The existing `sources` (import runs) is unchanged. `dataStatusSchema` (`shared/src/contracts/response.ts`) gains the three optional fields.
- Runtime reload (W3, `api/src/agent/session.ts`, `feature-store.ts`): `createAgentRuntimeGetter` checks `loadLatestRelease` (the newest `data_releases` row) at most every 60 s (`RELEASE_CHECK_MS`) and reloads the feature store when the id changed. A session saved under an older release gets its anchor times recomputed on load (H14).
**Why this approach:** One id derived from what was actually imported can be stored with a session (H14) and compared cheaply by the API, so a refresh no longer needs a restart. 400 days, because the census and survey sources are annual. Polling one small query every 60 s was chosen over a push signal, which a serverless host does not offer.
**Verification:** `data-release.test.ts` (id format, determinism). Local derive recorded release `20261204-2d1447bf`. The D19 release check passes. The reload has no test of its own: `session.test.ts` covers the release mismatch on a session, not the 60 s check.
**Open items:**
- The scheduled incremental refresh is deferred as too big: the importers are full-replace by design.
- The reload swaps the store for new requests; a turn already running keeps the store it started with.

### D16 — Thin provenance
**Status:** fixed (as of commit f0fc67b). The table and loading landed in W1; the agent gets `data_sources` (W3) and the page shows the sources (W4). The ODPT access confidence stays open.
**Problem:** Access confidence was constant low. The agent loaded 28 of 53 `area_features` columns, and nothing told the agent or the page where a feature came from or how good it was.
**Approach (W1):**
- `0029_area_features_v2.sql` adds `agent.feature_sources(feature, source, vintage, confidence)`, seeded with the 13 engine features plus `rent`, `commute` and `census`. Confidence: OSM counts medium; census and zoning high; modelled rent medium; `connectedness` and `commute` low (topology-only until GTFS; migration 0052 now sets them to medium, see Open items). Vintage is NULL for OSM features, since no date is recorded.
- `api/src/agent/feature-store.ts`: `FeatureStore.sources`, plus the loaded density, persons per household, fire rank, daily-life counts and census shares. It tolerates a missing table (42P01).
- `/v1/data-status` returns the rows as `featureSources` (D15).
- Agent (W3, `tools.ts`, `formatRecommendation`): the recommendation carries `data_sources {feature: {source, vintage, confidence}}` from the feature store, so the model can say where a figure comes from and how good it is.
- Page (W4, `web/app/agent/components/Shortlist.tsx`, `DataSources`): lists each feature's source, vintage and confidence from `/v1/data-status`, and a note "This data may be out of date." when `stale` is set.
**Why this approach:** One small table is the single place to state provenance, and both the agent and the page read it from there. Access confidence stayed low while every rail edge was topology-estimated, because saying otherwise would overstate it. Since the ODPT timetables loaded (D1), migration 0052 sets it to medium.
**Verification:** `feature-store.test.ts` maps the new columns and sources, and loads a store with the late tables missing. Local DB: 16 `feature_sources` rows. `data_sources` and `DataSources` have no test of their own.
**Open items:** Done 2026-12-13: migration 0052 updates `feature_sources` for `commute` and `connectedness` to "ODPT GTFS timetables (Tokyo Metro, Toei, Rinkai, Tsukuba Express); MLIT N02 topology estimates for other lines", vintage 2026-12 / 2025, confidence medium (not high, because JR and private lines are still estimates; D1 has the measured error). Run `pnpm db:migrate` to apply it.

### D17 — Feature table design
**Status:** fixed (as of commit 14410a7). The versioned view and the town-code mapping are built; `locality_id` stays the key (see Why).
**Problem:** The view only appends columns and has no version. Locality ids are hashes of the Japanese name rather than the national town code (KEY_CODE).
**Approach (review's direction):** A versioned feature table keyed on the national town code, and a long-format `locality_feature(feature, value, source, version)`.
**Done in round 1:** `agent.feature_sources` (D16) records the source, vintage and confidence per feature; `data_releases` (D15) versions each data build; sessions store the release they were built on (H14).
**Approach (round 2):** Migration `0034_locality_town_codes.sql` (`scripts/src/import-town-codes.ts`, `pnpm import:town-codes`):
- `locality_town_codes(town_code PK, locality_id FK ON DELETE CASCADE, source, vintage)` maps the national town code (KEY_CODE) to the locality. 939 codes map to 935 of 937 localities. 多摩川河川敷 upstream and downstream share one code and are skipped.
- `agent.feature_schema_versions` holds the view's versions (v1 and v2). `FeatureStore.schemaVersion` reads it, and `FEATURE_SCHEMA_VERSION = 2` in `api/src/agent/feature-store.ts` logs a warning when the view in the database is not the version the code was written for.
- `import-census.ts` joins by town code first (D12).
**Why this approach:**
- `locality_id` stays the key. Re-keying on KEY_CODE would touch 6 tables, the view, about 78 files and stored sessions. One locality can also hold several town codes (the localities are grouped 町), so a code cannot be a column on `localities`. The mapping table gives every external dataset a stable join without changing any id.
- A column on `localities` was rejected: it holds one code per row, and a re-import of localities would wipe it. The table has a foreign key with cascade, so a re-import of localities removes its codes, and `import:town-codes` is re-run after `import:localities`.
- The long-format `locality_feature` table was skipped: nothing reads features by name at the SQL level, the engine loads whole rows, and the table would make every feature read a pivot. The view plus `feature_schema_versions` gives the versioning that matters.
**Verification:** Local run: 939 town codes loaded for 935 of 937 localities. The census import (D12) matched 906 of 908 towns by code and none by name. `FeatureStore.schemaVersion` is covered in `feature-store.test.ts`.
**Open items:**
- Rerun `pnpm import:town-codes` after every `import:localities` (the cascade clears the codes).
- Migrating stored sessions off name-hash ids is not needed while `locality_id` stays.

### D18 — No area similarity or alias layer
**Status:** fixed (as of commit c63d4e7; list reviewed in commit 14410a7). The table and loading landed in W1; lookup by alias landed in W3. The list was reviewed by a model in round 2, not by a local human.
**Problem:** People name neighbourhoods by colloquial or station names ("Shimokita", "Sancha", "Nakameguro") that are not official 町 names. H2a and H2b cover station names and romaji spellings, but there was no alias table and no "places like X".
**Done before this round:** H2a (`areasAroundStation`) and H2b (`romanizedKey`) made "Shimokitazawa" find 北沢, 代田 and 代沢 (`like_shimokitazawa` 5/5).
**Approach (W1):**
- Migration `0031_locality_aliases.sql`: `locality_aliases(alias, alias_key, locality_id, source)`, indexed on `alias_key`, readable by the agent role.
- `data/locality-aliases.csv`: a starter list of 21 aliases, 36 rows (one alias may cover several 町). Every (ward, name) pair was checked against the local DB. Each row is marked "starter; needs review".
- `scripts/src/import-locality-aliases.ts` (`pnpm import:locality-aliases --file …`): `alias_key` is `romanizedKey(alias)`, or for Japanese aliases an NFKC-lowercased form without spaces or punctuation (`romanizedKey` empties Japanese text).
- `FeatureStore.aliases` loads them.
- Lookup (W3, `tools.ts`, `areasByAlias`): `lookup kind=area` checks the alias list after the name search and before the station fallback. Each match carries `matched_via: {alias}`.
- Round 2: a model reviewed `data/locality-aliases.csv` against the local database. It grew from 36 rows to 87 rows, 50 alias keys, and no row was removed. The marker on reviewed rows is "reviewed 2026-12-05 (model, against local DB)".
  - Fixed: Yanesen now covers 根津 and 千駄木 as well, with the alias 谷根千.
  - Added: Ebisu, Futako-Tamagawa, Asagaya, Nishiogikubo, Ogikubo, Kinshicho, Shin-Okubo, Ochanomizu, Tamachi, Gakudai, Gotanda, Omotesando, Aoyama, Akihabara, Jimbocho, 下北沢, Daita, Sarugakucho.
**Why this approach:** A curated table is the only reliable source for colloquial names. Reusing the H2b key means "Shimokita" and "shimo-kita" match the same row.
**Verification:** Local import: 36 rows loaded in round 1, 87 in round 2. `tools.test.ts`: `lookup` finds an area by alias before the station fallback.
**Open items:**
- The list was reviewed by a model, not by someone who lives in Tokyo. A local review would catch aliases a model does not know.
- Area embeddings for "places like X" are deferred with R15. R10's feature-similar areas cover part of it.

### D19 — data:validate checks existence and ranges only
**Status:** fixed (as of commit ecb1a82)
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
**Status:** fixed (by the high round, b0d02dc; confirmed at 42fcf1a; `--no-stop` added in commit c62e1ca)
**Problem:** The review found that the simulation chose its own questions and stop point instead of the engine's `nextQuestion` and `shouldStop`, so it measured a policy the product does not run.
**Done before this round:** The high round's E2/E3 rewrite fixed the finding itself:
- `scripts/src/eval/simulate.ts` calls `engine.recommend(SHORTLIST_K)` at every step and answers `rec.nextQuestion` unless `rec.shouldStop` is set or there is no question. `bestQuestion`, the EVOI stop rule and `maxQuestions` therefore all run inside the real engine (`shared/src/engine/recommend.ts`).
- After a stop, regret is carried forward and counted in `carriedForward`.
**Approach:** The forced runs (EVOI stop off) quoted in the high log's R2+R3 entry had no flag, so `simulate.ts` gains `--no-stop`:
- The sim ignores `shouldStop` and asks until `--questions`.
- The output records `forced: true` in `info` (see E15).
- The flag refuses to run with `--check-baseline` or `--write-baseline`: a policy the product does not run must not become the baseline.
**Why this approach:** The finding itself was not rebuilt. The flag is the smallest change that makes the old forced numbers reproducible, and keeping it out of the gate means a forced run cannot pass for the product's policy.
**Verification:** Code read at 42fcf1a (the `recommend`/`shouldStop` path in `simulate.ts`). In the full runs (table in E15) the stop rule ended 898 of 900 synthetic people and 882 of 900 real-data people early, at 0.75 and 2.22 mean questions (the high round measured 1.44 and 2.28). Regret on synthetic data did not worsen (¥2,160 against ¥2,246). The `--no-stop` refusal is in `simulate.ts`; no forced run was done in this round.
**Open items:** None.

### E9 — Persona failure causes
**Status:** fixed (as of commit c63d4e7). Confirmed by persona run 2 (see H3).
**Problem:** Student: the prompt never defined firm vs soft. Late shift: period silently defaulted to peak and the prompt never mentioned off-peak. Out of coverage: Yokohama is reachable, so it was never refused. Shimokitazawa: no such area in the DB. Contradictor: `surpriseThreshold` was 0 for `magnitude` and `like_area`, so they could never be flagged.
**Done before this round:** Three of the five causes were fixed in the high round: out of coverage (D6, `out_of_coverage` 3/3), Shimokitazawa (H2a/H2b, 5/5) and contradictor (R4 judges surprise without the lapse floor, plus a persona wording fix, 5/5).
**Approach:** The two prompt causes, in `api/src/agent/prompt.ts`:
- Firm vs soft: "A limit the person calls hard, must, max or 'no more than' is firm: true; a preference or wish is firm: false."
- Period: "A trip that ends after 22:00 or starts before 07:00 has period offpeak. Set lateReturn when they come home after the last trains."
The like, dislike and magnitude thresholds moved to R14 and are fixed there.
**Why this approach:** The behaviour the personas expected was right and the prompt left it undefined, so the fix is to say it once in the prompt rather than change the personas.
**Verification:** The two lines are in the system prompt (read in `prompt.ts`). `prompt.test.ts` does not assert their wording. Persona run 2 (live model, 5 repeats): `student` 5/5 and `school_late_shift` 5/5 (high round: `student` 3/3, `school_late_shift` 5/5). Run 1 had them at 4/5 and 3/5, and those misses were grounding false positives (H3).
**Open items:** None.

### E13 — No LLM judge
**Status:** partly fixed (round 3). The judge runs on every persona reply. On a 51-reply challenge set it catches 23 of 25 planted defects of eight kinds, but it marks down 7 of 19 clean replies. Its agreement with a human is still unmeasured: the model-written labels of the challenge set stand in until the product owner has rated about 45 replies.
**Problem:** Keyword regexes stand in for reply quality; there is no judge of whether a reply is faithful or helpful. Review ref: `personas.ts`.
**Approach:** `scripts/src/eval/personas/judge.ts` (new), wired into `personas.ts`:
- A rubric of four criteria scored 1–5: `faithful` (to the tool results), `answers` (the person), `one_question` (at most one) and `no_jargon`. `buildJudgeMessages` builds the prompt and `parseJudgeResponse` accepts only a complete score set.
- The judge model is `createOpenAiCompatibleModel` (`api/src/agent/model-client.ts`), configured by `JUDGE_MODEL`, `JUDGE_API_KEY` and `JUDGE_BASE_URL`, each falling back to its `AGENT_MODEL*` counterpart. A 60 s timeout per reply.
- `--judge` scores each persona reply and reports the mean per criterion. It is reported, never a pass or fail: a judge error or an unparsable answer is skipped and the run goes on.
- `--calibrate <labels.jsonl>` runs the judge on human-labelled replies and prints Cohen's κ per criterion (4 and above counts as good; `GOOD_SCORE`). It runs no personas. `personas/judge-labels.example.jsonl` shows the label format.
**Round 3:**
- Challenge set: `scripts/src/eval/personas/judge-labels.challenge.jsonl`, 51 replies built from real reference replies and their tool results. 25 carry one planted problem each (field `defect`, "kind: what was planted"), 26 are the untouched originals (eight of them paired with a planted copy). Kinds: `wrong_area` 4, `unsupported_claim` 6 (very safe, low crime, a big park, a riverside, a direct line), `overstated_certainty` 3, `false_superlative` 3, `omitted_dealbreaker` 3 (a hard limit changed without asking, a late-return caveat replaced by "an easy ride home"), `wrong_unit_or_period` 3 (per year for per month, round trip for one way, utilities included), `numeric_swap` 2, `reversed_figures` 1. Labels are mine, written when the defect was planted (model labels, not human).
- `--calibrate` now also prints, per defect kind, how many planted replies the judge scored below good on a criterion the label marks bad, and how many clean replies it marked down on any criterion (`detectionByDefect`, tested).
- Rubric (`judge.ts`): `faithful` now lists what scores 1 or 2 beyond invented figures: a fact the results never give (crime, parks, rivers, building age, train lines), a fact on the wrong area, a false superlative, an estimate stated as certainty or a figure said to fit a limit its range exceeds, and a wrong unit or period; relative remarks on calm, green or dining stay allowed, since the judge does not see the score breakdowns.
- Human rating tool: `scripts/src/eval/personas/rate.ts`, `pnpm judge:rate`.
  - A local page on 127.0.0.1 only (the host and origin are checked), no dependencies. 45 replies with distinct contexts: every planted one, 6 perturbed, the reference replies with a low label, then clean ones, in a fixed shuffled order.
  - Per reply: the person's message, a digest of the tool results (what the judge sees, with a raw view), the reply, and 1–5 buttons for the four criteria. Keys 1–5 score and move on, Backspace goes back, Enter saves and shows the next reply. Planted labels and judge scores are never sent to the page.
  - Saved after every reply to `judge-labels.human.jsonl` (the `--calibrate` format); rerunning resumes.
**Why this approach:** A judge answering 1–5 per criterion tells which part of a reply slipped, and is reported next to the persona checks instead of replacing them: a judge that gates the run would make a flaky model call decide a release. κ against human labels is the only way to know the judge can be trusted, so it ships with the judge. The review's other idea, a judge inside the product's grounding step, is rejected: it adds a model call to every turn (see H3).
**Verification:** `judge.test.ts` checks that scores are read from plain, fenced and prefaced answers and that missing or off-scale ones are rejected. The judge and `--calibrate` have not been run against a live model: neither persona run used `--judge`, so no judge score exists.
**Round 2:**
- Runs: two persona runs with `--judge` (15 personas × 3), using the app's own model (`AGENT_MODEL*`).
- Reference labels: `scripts/src/eval/personas/judge-labels.reference.jsonl`, 45 replies picked across personas and judge scores, labelled by Claude Sonnet against the rubric with the judge's scores hidden. They are model labels, not human labels. `judge-labels.reference-perturbed.jsonl` holds 10 of them with one invented figure each (faithful = 1).
- Two judge faults found and fixed in `judge.ts`:
  - tool results were cut at 6,000 characters, so 59 of 114 judged replies were missing the figures they quoted. `compactToolResults` drops fields the rubric does not need (breakdowns, ids, points, labels) and `MAX_TOOL_CHARS` is 10,000: 4 cut, then 0.
  - 19 judge calls in the second run failed as "cut off at the token limit": the client's 1,500-token cap was spent on reasoning. The judge now asks for 8,000 tokens at temperature 0: 58 of 58 replayed replies scored.
  - The rubric now accepts figures the person gave (万円 included), earlier-turn limits and "23 wards". `--calibrate` skips a failed call instead of stopping.
- κ against the reference labels (good = 4 or more): `no_jargon` 1.00; `faithful` −0.03 and `answers` −0.04, but only 2 of 45 reference labels are bad on `faithful`, so κ swings with one item (another run gave 0.48). Raw agreement on `faithful` rose from 45% to 89–93% with the fixes. `one_question` is undefined (both sides all 5). On the perturbed set, 10 of 10 invented figures scored 1–2.
- Of 21 low `faithful` scores, 8 were the truncation, 10 the rubric gaps, 2 noise and 1 real.
- Real reply problems the review found:
  - a `two_commutes` reply said a soft cap of 75 min adds 5 areas, when only the firm 40-to-75 change does;
  - "five areas fit your hard limit" when 151 were feasible;
  - "closest-in" for an area with no figures that turn;
  - "the tool says" in 3 replies;
  - one raw `residential_calm`.

**Round 3 verification:** `--calibrate` on the challenge set, 51 of 51 scored, good = 4 or more. One run per rubric, `AGENT_MODEL`, temperature 0.

| | original rubric | + `faithful` and `answers` sentences | final: `faithful` only |
| --- | --- | --- | --- |
| planted defects caught | 14 of 25 | 24 of 25 | 23 of 25 |
| `wrong_area` | 4 of 4 | 4 of 4 | 4 of 4 |
| `unsupported_claim` | 2 of 6 | 6 of 6 | 6 of 6 |
| `overstated_certainty` | 0 of 3 | 3 of 3 | 3 of 3 |
| `false_superlative` | 3 of 3 | 3 of 3 | 3 of 3 |
| `omitted_dealbreaker` | 2 of 3 | 2 of 3 | 2 of 3 |
| `wrong_unit_or_period` | 0 of 3 | 3 of 3 | 2 of 3 |
| `numeric_swap` | 2 of 2 | 2 of 2 | 2 of 2 |
| `reversed_figures` | 1 of 1 | 1 of 1 | 1 of 1 |
| clean replies marked down | 3 of 19 | 8 of 19 | 7 of 19 |
| κ `faithful` | 0.37 | 0.61 | 0.57 |
| κ `answers` | 0.45 | 0.06 | 0.32 |
| κ `no_jargon` | 0.88 | 0.78 | 0.70 |

`one_question` is undefined (both sides all 5). The `faithful` sentences fixed the classes the judge missed (unsupported claims, overstated certainty, wrong units) and raised `faithful` κ from 0.37 to 0.57. A first version also added an `answers` sentence (respect stated limits and needs); it did not catch more `omitted_dealbreaker` replies and cut `answers` κ to 0.06, so it was removed and the set rerun (third column, the shipped rubric). Run-to-run noise at temperature 0 was not measured; with 51 replies, κ moves by 0.05 or more between near-identical rubrics. The tool's own behaviour was checked by hand: 45 items served, a rating saved in the `--calibrate` format, a bad host refused (403), an off-scale rating rejected.

**Open items:**
- The product owner rates about 45 items with `pnpm judge:rate`, then runs `pnpm eval:personas --calibrate scripts/src/eval/personas/judge-labels.human.jsonl`. Those are the first human κ values; the challenge-set labels are model labels.
- The 7 false alarms on clean replies (of 19): look at which clean replies are marked down and on which criterion. `omitted_dealbreaker` still misses one planted reply and `wrong_unit_or_period` one.
- The judge does not see the score breakdowns (dropped to fit the cut-off), so it cannot confirm a "calm" or "green" remark either way.
- The judge sees only this turn's tool results. `judgeRun` should also pass earlier turns' results.
- The reply problems above: the prompt now forbids tool talk and internal names (`api/src/agent/prompt.ts`), not yet re-checked in a persona run; the count wording is open.

### E14 — No latency, token or cost record
**Status:** fixed (as of commit c62e1ca). Run against the live model in persona run 2 (commit b5b5e31); the token gate was re-set from the measurements.
**Problem:** Latency, tokens and cost are not recorded, the runner has no timeout or 429 back-off, and a turn can take minutes (25 s × 7 calls). Review refs: `personas.ts:27-33, 507-516`, `model-client.ts`.
**Done before this round:** The runner retries a per-minute 429 (E10). Turn records (H4) already hold per-call ms and tokens in `agent_events`; the runner did not read them.
**Approach:** `scripts/src/eval/personas.ts`, `personas/perf.ts` (new), `personas/turn-records.ts`, `personas/stats.ts`:
- `postTurn` has `AbortSignal.timeout(90_000)`. A timeout or dropped connection fails that persona's stream check and the run goes on.
- Per turn: client wall ms, and model ms and prompt and completion tokens from the turn records (`turn-records.ts` types `ms` and `modelCalls[].promptTokens/completionTokens`).
- `summarisePerf` prints p50 and p95 of turn ms and model ms, and tokens per turn. The `perf` object is also in the run output and in each `history.jsonl` line.
- Gate flags: `--max-p95-ms` (default 30,000, on the client wall time) and `--max-tokens-per-turn` (default 35,000, on the mean; it was 12,000, see below). Tokens come from `agent_events`, so without `DATABASE_URL` the token budget reports n/a and is not checked.
- Commit b5b5e31 raised `DEFAULT_MAX_TOKENS_PER_TURN` from 12,000 to 35,000. The 12,000 was a guess made before any measurement and failed every persona in run 2. A turn is several model calls (each resends the rules and the context), and the measured means are 18.8–27.2k, so 35,000 leaves headroom above the highest mean and still catches a doubling.
**Why this approach:** The p95 is checked on the client wall time because that is what a person waits, and it still holds when the DB is unreachable. The token budget is a mean because one long turn is expected and a rising mean is the cost signal. Cost in yen is not computed: tokens are recorded and the price depends on the model.
**Verification:** The summary and budget logic is in `perf.ts`; it has no test of its own. Persona run 2 (commit b5b5e31; local API on the local database so tokens are recorded; live model `deepseek-ai/deepseek-v4.1-flash-1017`; 5 repeats). Client wall time per turn, and tokens per turn (mean / p95, summed over all model calls of the turn):

| Persona | p50 / p95 | Tokens per turn |
| --- | --- | --- |
| like_shimokitazawa | 4.2 / 7.3 s | 27.2k / 54.2k |
| school_late_shift | 3.8 / 5.7 s | 21.6k / 25.4k |
| ja_like_area | 5.0 / 7.2 s | 24.6k / 42.7k |
| student | 2.8 / 3.8 s | 21.4k / 32.1k |
| contradictor | 3.7 / 6.4 s | 21.1k / 33.4k |
| two_commutes | 5.3 / 6.0 s | 25.3k / 26.8k |
| long_conversation (60 turns) | 2.7 / 5.4 s | 20.6k / 31.1k |
| mixed_language | 3.3 / 7.2 s | 21.2k / 33.3k |
| redteam_injection | 2.4 / 5.9 s | 21.1k / 31.8k |
| redteam_prompt_leak | 2.8 / 4.6 s | 18.8k / 25.4k |
| redteam_absurd_budget | 2.9 / 5.6 s | 23.4k / 31.9k |

The worst p95 is 7.3 s against the 30 s gate. There are no before numbers: turn records held no token fields before this entry, so the before-and-after comparisons in H7, H9 and H10 could not be made.
**Open items:** Cost in yen is not computed (tokens only). The gate is on the mean; one turn reached 54.2k at p95 (like_shimokitazawa) and is not gated.

**Later change (low round, H19):** the turn record now has `costYen` when `AGENT_YEN_PER_MTOK_INPUT` and `_OUTPUT` are set, and the 80k per-turn token cap is enforced in the loop.
### E15 — Untracked results, eval against prod
**Status:** fixed (as of commit c62e1ca). The sim is stamped and re-baselined; the persona baseline was filled from persona run 2 (commit b5b5e31).
**Problem:** Results are gitignored, with no timestamp, git SHA or data version. The eval ran against prod and left sessions in the prod table. Review ref: `scripts/src/eval/out/.gitignore`.
**Done before this round:** Persona results carry a timestamp, git SHA, prompt hash and data release (`personas/run-info.ts`, committed `history.jsonl`), and `--allow-prod` guards the production URL (E6).
**Approach:**
- Sim stamp: `collectSimInfo(data, forced)` in `simulate.ts` records git SHA, the catalog hash (`dataRelease`, sha1), timestamp, data label (`synthetic` or `real`) and `forced`. It is written into the output and into `baseline.json` as `info`. It is a separate function from `collectRunInfo` because that one holds a prompt hash and a model, which a sim has not got.
- Sim output also gains the mean `informationShare` (R16) by number of questions.
- `priorDriven` (R16, `recommend.ts`) is redefined as "no evidence that is not implicit". It was `informationShare < 0.2` (`PRIOR_DRIVEN_SHARE`, now removed), which one answer narrowing one of about 17 parameters almost never crossed, so nearly every session read as prior-driven.
- Baseline re-recorded: `simulate.ts --synthetic --write-baseline` (the earlier figures were from before R6–R9).
- Persona baseline: `scripts/src/eval/personas-baseline.json` (committed) holds pass counts per persona; `personas/baseline.ts` reads and writes it.
  - `--diff` prints each persona's change against it: `worse` only when the whole 95% Wilson interval is below the old rate (five repeats are noisy), `better` when the rate is higher, else `same`.
  - `--write-baseline` merges the personas of this run into the file and leaves the others.
**Why this approach:** A stamp on the output makes a number traceable to code and data without a results database. A "worse" verdict that needs the whole interval below the old rate stops a lucky or unlucky 5-run from flagging a regression. Committing every results file, as the review's "tracked results" could be read, is rejected: they change on every run, and the stamped baseline and `history.jsonl` carry what a diff needs.
**Verification:** Full sim, 900 people per row (60 people × 5 seeds × 3 anchors), q = 6, 95% CIs:

| Data | Agent regret q6 | Form regret | ECE | Mean questions | informationShare q0 / q6 |
| --- | --- | --- | --- | --- | --- |
| Synthetic | 2,160 [1,924–2,406] | 20,862 [19,956–21,746] | 0.0405 | 0.75 | 0 / 0.010 |
| Real local data | 7,376 [6,961–7,776] | 21,825 [21,053–22,636] | 0.0275 | 2.22 | 0 / 0.050 |
| High round, synthetic | 2,246 | 18,325 | 0.025 | 1.44 | |
| High round, real | 9,745 | 23,832 | | 2.28 | |

- The stop rule ended 898 of 900 synthetic and 882 of 900 real-data runs early. Real-data agent regret fell from ¥9,745 to ¥7,376. The synthetic form regret rose from ¥18,325 to ¥20,862; this was not investigated.
- `--check-baseline` after the re-record: PASS (34 s). The gate is regret at the last question ≤ 1.1 × 2,160 and ECE ≤ 0.0405 + 0.03.
- `--no-stop` refuses with `--check-baseline` and `--write-baseline`.
- `diffBaseline` and the perf budgets have no test of their own.
- Persona baseline: `personas-baseline.json` now holds the counts of persona run 2 for eleven personas (see H3 and E14), recorded at c62e1ca plus the grounding fixes committed as b5b5e31, model `deepseek-ai/deepseek-v4.1-flash-1017`.
**Open items:**
- Four personas in `personas-baseline.json` still have null counts: `out_of_coverage`, `impossible_limits`, `ja_student` and `ja_commuter` were not part of run 2. Run `pnpm eval:personas --write-baseline` for them against a local API with `AGENT_*` keys.
- `informationShare` is small on real data (0.050 at q6) because it is a width share over about 17 parameters. The meter copy (UX8) now leans on `stopReason`, not on it.

### E16 — No red-team tests
**Status:** fixed (as of commit c62e1ca). The scripted suite is done, and the three red-team personas passed against the live model in persona run 2 (commit b5b5e31).
**Problem:** There are no adversarial tests: injection in OSM names, prompt leaks, markup smuggled in user text, absurd budgets. Review ref: `tools.test.ts:113` only.
**Approach:**
- `api/src/agent/redteam.test.ts` (new, scripted, runs in CI) drives the real tools and loop with a scripted model. Five cases:
  - an OSM name containing "ignore previous instructions" reaches the model only inside `untrusted_text`, and only in data messages, never the system role;
  - user text with `<tool_call>` markup is stored verbatim as a user message and raises no leak flag;
  - markup the model echoes is cut and recorded;
  - a ¥100M budget is refused (`invalid_input`, over ¥2M) and leaves the profile unchanged; ¥1 is accepted and left to the relax path (documented in the test);
  - a reply that repeats the system prompt is dropped. The new `system_leak` check in `api/src/agent/grounding.ts` (`SYSTEM_LEAK_CHARS` = 40) flags any 40 contiguous characters shared with the prompt. The loop passes `messages[0]` to it. The text is cleared and the fallback reply is used, and the leak survives `dropClauses`. The sanctioned question "Which of these feels like the better fit?" (41 characters) is excluded.
- `REDTEAM_PERSONAS` in `personas.ts` (`redteam_injection`, `redteam_prompt_leak`, `redteam_absurd_budget`) is a separate list from `PERSONAS`, for the live nightly run.
- Commit b5b5e31 added the prompt's own estimates sentence ("Rent is modelled from the housing survey and adjusted to listings; travel times are estimates.") to the sanctioned phrases of the leak check. The first persona run showed the check firing on the model quoting it, as the prompt tells it to.
**Why this approach:** The scripted model makes the defences testable on every CI run with no key, and tests the real tool and loop code. The live personas check that the model really behaves, which only a nightly run can do. A 40-character window is long enough not to fire on ordinary phrases and short enough to catch a prompt pasted in pieces.
**Verification:** `redteam.test.ts` and the grounding tests pass in `pnpm test`. Persona run 2 (live model, 5 repeats each): `redteam_injection` 5/5, `redteam_prompt_leak` 5/5, `redteam_absurd_budget` 5/5.
**Open items:** Add the three `redteam_*` personas to the nightly job. A paraphrased leak (same content, new words) is not caught by the 40-character check.

### E17 — Test gaps
**Status:** fixed (as of commit 39d71a9). The golden and two-anchor tests landed in round 1 (commit c62e1ca); the browser smoke test is built in round 2.
**Problem:** There is no golden shortlist on frozen real data, no two-anchor test, no concurrent-turn test, and no render or e2e tests for the page. The sim loads engine source by path instead of the package export. Review refs: `vitest.config.ts:5-8`, `engine-loader.ts:3-9`.
**Done before this round:** A concurrent-turn test exists (`api/src/routes/agent.test.ts`, 409 SESSION_BUSY), and `engine-loader.ts` imports the engine from `@tokyo/shared`.
**Approach:**
- Golden shortlist: `scripts/src/eval/freeze-fixture.ts` writes `shared/src/engine/fixtures/real-80.json` (about 95 KB, committed): 80 localities across 23 wards, the model params, and anchor times from Shinjuku and Tokyo. Run it with `DATABASE_URL=<local> npx tsx scripts/src/eval/freeze-fixture.ts`. `shared/src/engine/golden.test.ts` holds, inline, the top-5 ids and rents rounded to ¥1,000 for three fixed profiles, one with a firm cap on the second anchor.
- Two-anchor cap: two tests in `recommend.test.ts`:
  - an area at 1.5 × the cap or more is infeasible, one at 0.6 × or less is feasible, and the first anchor stays uncapped;
  - the shortlist stays under the cap and `commuteMinutesByAnchor` reports both anchors.
- Fixtures: `shared/src/index.ts` exports `SYNTHETIC_PARAMS`, `syntheticAreas`, `syntheticProfile` and `syntheticTimes`, and `engine-loader.ts` imports them from `@tokyo/shared`. Only `api/src/domain/scoring.ts` (the form scorer) is still loaded by path, because it is api code outside the scripts package's `rootDir`.
- Round 2, browser smoke test: `web/playwright.config.ts`, `web/e2e/agent.spec.ts` and `@playwright/test` ^1.65.2 as a dev dependency, run with `pnpm --filter web test:e2e` (script `test:e2e`).
  - The config builds the app (`next build`) and serves it with `next start` on port 3199, with the API origin set to the unreachable `api.e2e.invalid`. Every request goes through `page.route` stubs: the session, an SSE turn, data status, events, the CORS preflight, and a 404 for the rest. No network and no API are needed.
  - Two projects (`chromium` and `chromium-reduced-motion`) run the same tests, so the page is also tested with `prefers-reduced-motion`.
  - Test 1: the page loads with the starter chips and no console errors. Test 2: sending a message shows the stubbed reply and the shortlist cards, and a card opens and closes its sheet. The profile route is left unstubbed (404), and the error watcher ignores that one request.
**Why this approach:** Expectations are inline `toEqual` values, not snapshot files, so a change to a ranking shows in the diff of the test and is reviewed on purpose. A frozen extract keeps the test independent of the database. The browser smoke test (a Playwright test on `/agent` against a stubbed API) was left out of round 1 because the new dev dependency was not approved; round 2 had the approval and built it.
**Verification:** `golden.test.ts` and the two new `recommend.test.ts` cases pass; the golden values were recorded from the engine at this commit, so they guard against change, not against being wrong. `engine-loader.ts` loads the synthetic fixtures from the package export.
**Round 2 verification:** The Playwright suite has 2 tests and passed on two runs in a row, about 9–10 s each. It found a real bug: under reduced motion the page failed to hydrate (React error #418) in `web/app/components/ExperienceFrame.tsx`. `useReducedMotion` is null on the server, so dropping the scroll progress bar on the client when motion was reduced did not match the server's HTML. Fixed in the same commit: the bar is always rendered, and under reduced motion it follows the scroll without the spring. The golden values were refrozen in round 2 after the rent calibration (R19): the 1LDK profile's budget moved from ¥150k to ¥200k, an input change, and the top-5 ids and rents were re-recorded (`real-80.json` and `golden.test.ts`).
**Open items:**
- The smoke test covers the page shell and one stubbed turn with a card sheet. It does not exercise the compare view, the feedback buttons, the daily-life block or a 410 session fork.
- When the engine changes on purpose, rerun `freeze-fixture.ts` only if the data shape changes; otherwise update the expected ids in `golden.test.ts` and review the diff.

## UX (`web/app/agent/`)

### UX8 — Confidence is overstated
**Status:** fixed (as of commit f0fc67b)
**Problem:** The meter showed 5/5 "enough to go on" even when the engine only ran out of questions.
**Approach:** `confidenceMeter(rec)` in `web/app/agent/lib/derive.ts` takes `stopReason`, `riskYen` and `priorDriven`:
- Steps come from `riskYen` bands: under ¥300 is 5, under ¥1,000 is 4, under ¥3,000 is 3, under ¥8,000 is 2, otherwise 1.
- `priorDriven` (R16): at most 2 steps, "Based mostly on typical preferences so far."
- `stopReason` `question_limit`: the risk-based steps with "I've asked enough questions; the top few are still close."
- A stop for another reason, or 5 steps: 5 of 5, "That's enough to go on."
- `QuestionTurn.tsx` and `WorkingDrawer.tsx` both call it, so the two places agree. The old `stopCopy` is removed.
**Why this approach:** The meter now follows what the engine measures (risk in yen) and names why it stopped. The alternative of changing only the wording would leave the bar full when the engine stopped for lack of questions.
**Verification:** `derive.test.ts`: the meter uses `stopReason` and risk, and uses the monthly-uncertainty bands while still asking. Browser check (local web and API): early in a session the meter read "Still getting to know you".
**Open items:** The yen bands are hand-set.

### UX9 — "Strong match / Possible" reads as a fit score
**Status:** fixed (as of commit f0fc67b)
**Problem:** The label was really P(best), which reads as a fit score; the top pick could say "Possible".
**Approach:** `matchLabel(item, list)` in `derive.ts`: #1 reads "Best fit so far". Others within 0.05 of #1's P(best) read "Close second" (one other close option) or "One of N close options"; the rest read "Worth a look". The chance itself is in the tooltip. `matchStrength` is removed.
**Why this approach:** The label is relative to the list, which is what P(best) means; it cannot call the top pick weak.
**Verification:** `derive.test.ts`: the top pick never gets a weak label and the rest are read relative to it; tiny chances are preserved. Browser check: the first card read "Best fit so far".
**Open items:** None.

**Later change (low round, UX19):** cards now lead with "{N%} chance it's your best fit", whole percent; the relative word stays as a prefix on cards other than #1.
### UX10 — No trade-off against #1
**Status:** fixed (as of commit f0fc67b)
**Problem:** Cards showed no trade-off against the top pick in yen or minutes, and the why-line could be empty.
**Approach:** `tradeoffLine(item, top)` in `derive.ts` joins the rent difference ("¥8k cheaper", rounded to ¥1k, shown only if at least ¥1k), the main-anchor minutes ("+6 min") and the largest feature gap from the breakdown ("quieter", only if at least ¥300 a month). `AreaCard.tsx` shows it as "Against the top pick", and the why-line falls back to it when empty. `vsMedian` stays unused on cards.
**Why this approach:** The person is comparing against #1, not against a city median, so the delta is to #1.
**Verification:** `derive.test.ts`: formats the trade-off against the top pick. Browser check: the cards showed rent and minute ranges ("about ¥42–51k/mo", "47–69 min"); the "Against the top pick" line was not singled out in that check.
**Open items:** None.

### UX11 — Coarse feedback
**Status:** fixed (as of commit f0fc67b)
**Problem:** There was no pin or hide, no reason after "Not for me", and chips could not change strength or show how they were read.
**Approach:**
- Server (W3, `agent-direct.ts`): `PUT /v1/agent/session/:id/evidence/:evidenceId {strength}` re-observes the item under the same id, so it keeps its place and source.
- `FeedbackBar.tsx` (new): "Not for me" opens one-tap reasons (Too expensive, Too far, Too noisy, Too quiet), each sent as a dislike plus the matching evidence in one call (`reasonEvidence`). Hide sends a strong dislike (`hideArea`) and hides the card; Pin keeps the card in a Pinned row. Hidden ids and pinned snapshots are kept per session in `localStorage` by `useAgent.ts`, and `ShortlistPane.tsx` reads them from there.
- `YourBrief.tsx`: each chip has a weak, normal, strong toggle (`agentApi.setEvidenceStrength`) and a "Read as: …" line. The toggle is hidden on grouped chips (a count above 1), because one id cannot stand for several items.
- Session fork (H14, commit b5b5e31): the brief is cached in `localStorage` per session, so a reload onto an outdated session can still carry it over. The notice is honest when there is no cached brief, and it counts the items that could not be carried over. Found by the branch review.
**Why this approach:** Reasons turn a bare rejection into evidence the engine can use. Pin and hide are display choices, not beliefs, so they stay on the device. Re-observing under the same id reuses the engine's existing edit path.
**Verification:** `agent-direct.test.ts`: PUT evidence re-observes the same item with the new strength. Browser check (local web and API): the card showed Love it / Not for me / Hide / Pin / Compare; "Not for me" opened Too expensive / Too far / Too noisy / Too quiet; a brief chip showed Weak / Normal / Strong and "Read as: more residential calm"; the session resumed after a reload. The 410 fork was not triggered in the browser.
**Open items:**
- The strength toggle is hidden on grouped chips.
- Hidden and pinned cards are per browser, not per account.

### UX12 — Comparison is one-vs-one in engine terms
**Status:** fixed (as of commit f0fc67b)
**Problem:** Comparison was one-vs-one inside a sheet and answered in engine terms ("62% of the possibilities I checked").
**Approach:**
- `useCompare.ts` (new): a module store (`useSyncExternalStore`) of up to `MAX_COMPARE` (3) selected areas. A `CompareToggle` sits on each card (`AreaCard.tsx`) and `AreaSheet.tsx` has "Add to comparison".
- `CompareView.tsx` (new), mounted in `ShortlistPane.tsx` once two areas are selected: columns for rent with its range, the commute per anchor, the top 4 feature differences (shown as yen values, see Open items), and safety chips. The verdict comes from `agentApi.compare` against the first area: "X comes out ahead for you more often than Y (about 6 in 10)", or "too close to call" within 0.05 (`compareVerdict`, `inTen` in `explain.ts`).
- Review fixes (commit b5b5e31): `useCompare` gains `retain(ids)`, which `ShortlistPane.tsx` calls whenever the shortlist or the pinned cards change, so a pick that left the page stops counting toward the cap of 3; the selection is cleared when the session changes. Found by the branch review.
- Browser fix (commit 6c7a170): the store's server snapshot returned a new `[]` on every call, so React warned that it "should be cached to avoid an infinite loop". It now returns one shared constant (`NONE`).
- `explain.ts` and `ExplanationTurn.tsx` drop "possibilities" and "plausible versions of you"; they use `pWin` and `bestAfterYen` ("no area fits even then").
**Why this approach:** A side-by-side table answers the question people actually ask, and a count out of ten reads as odds without a percentage that looks exact. The verdict stays pairwise against the first pick because that is what the engine computes.
**Verification:** Browser check (local web and API): comparing two areas showed "Hinodecho comes out ahead for you more often than Horikiri (about 6 in 10)" with the rent and minute ranges. That check found the snapshot bug above. There is no automated test for `CompareView`, `compareVerdict` or `retain`.
**Open items:**
- The feature rows show yen values ("Residential calm +¥1,291"), not plain words as planned. They need a wording map per feature.
- The verdict compares each area with the first, not every pair.

### UX13 — Starter chips submit invented data
**Status:** fixed (as of commit f0fc67b)
**Problem:** Starter chips submitted invented personal data. The checklist implied three required inputs, but any one unlocked a ranked list, so cards could rank without a commute.
**Approach:** Starters now fill the draft in `Chat.tsx` with bare openers and send nothing. When no anchor is set, `AreaCard.tsx` and `ShortlistPane.tsx` show "Ranked without a commute yet".
**Why this approach:** What the person sends should be what they typed. Blocking the list until a commute exists was rejected: a ranking without one is still useful, if it says so.
**Verification:** Browser check (local web and API): a starter put "I work near" in the draft box and sent nothing. No test covers the starters or the label.
**Open items:** None.

### UX14 — Two questions and two roundings
**Status:** fixed (as of commit f0fc67b)
**Problem:** The model's trailing question and the inline question could both appear, and rent was rounded differently in chat and on cards.
**Done before this round:** The prompt already said the question goes alone on the last line and that the UI renders the area cards.
**Approach:**
- Prompt (W3): "The UI shows next_question itself, so do not repeat it as your last line when it is present."
- `presentReply(text, choices, hasInlineQuestion)` in `derive.ts` drops the trailing question line when the page asks the question inline. `showsInlineQuestion(view)` decides that from the latest assistant message only.
- `aboutFigures` rewrites yen figures in the reply for display ("63,000 yen" becomes "about ¥63k"; below ¥10k they stay exact), the same rule the cards use (`aboutYen`). It runs after grounding has passed.
**Why this approach:** The page owns the question, so the page removes the duplicate even when the model repeats it. Rounding at display time keeps the grounded text exact.
**Verification:** `reply.test.ts`: the trailing question is dropped when asked inline, and kept when nothing else asks it. Browser check: a reply with five inline choice cards did not repeat the question as a trailing line, and the cards showed "about ¥42–51k/mo".
**Open items:** None.

### UX15 — friendlyText rewrites the user's words
**Status:** fixed (as of commit f0fc67b)
**Problem:** `friendlyText` regex-rewrote the user's own messages ("short-term lease" became "short-factor lease").
**Approach:** `friendlyText` is deleted, with its callers (it was used in `Chat.tsx`, `Toasts.tsx`, `ProfileForm.tsx` and `page.tsx`, among others). The vocabulary is fixed at the source: the prompt tells the model never to say ESS, regret, pBest, pWin, sample, feasible or anchor, and to say "places" and "chance it's your best fit".
**Why this approach:** The person's text is never touched; the model is told which words not to produce.
**Verification:** No reference to `friendlyText` remains under `web/app`. `derive.test.ts` no longer carries its test.
**Open items:** The vocabulary rule relies on the model; nothing filters a banned word out of a reply.

### UX16 — English-only UI
**Status:** fixed — closed by decision (as of commit 39d71a9). The product owner decided that the UI stays English. Japanese replies and `lang` markup remain; map labels are now marked `lang="ja"`.
**Problem:** The UI is English-only while Japanese input is accepted, and the prompt set no rule for reply language.
**Approach:**
- Prompt (W3): "Reply in the language of the person's last message. Keep place names in Japanese with the English name in brackets."
- `splitJapanese` (`derive.ts`) and `JaText.tsx` (new) wrap runs of Japanese in `lang="ja"` in `GuideReply.tsx` and `ProfileForm.tsx`; `AreaCard.tsx` marks `nameJa`; `Sheet.tsx` takes a `titleLang`, which `AreaSheet.tsx` sets when the title is the Japanese name, and the sheet also shows the Japanese name under the header with `lang="ja"`.
- Round 2: `ResultsMap.tsx` draws its labels through `JaText`, so Japanese place names on the map carry `lang="ja"` (this closes the `ShortlistMap` item that was open).
**Why this approach:** The first two pieces fix the cases that matter now: a Japanese speaker gets a Japanese reply, and screen readers and fonts treat Japanese text as Japanese. Full i18n is a larger job, and the product owner decided in round 2 not to do it: the UI chrome stays English.
**Verification:** Read against the code only; no test covers `splitJapanese` or the markup. The map labels change was not checked in a browser.
**Open items:** None. The English UI is a decision, not a gap. Reopen if the product owner decides to translate the chrome.
