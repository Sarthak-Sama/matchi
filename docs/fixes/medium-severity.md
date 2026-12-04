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
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** There are 797 residential L01 points, about 0.85 per locality, and 114 localities whose nearest point is over 1 km away. 419 carry a `ward_fallback` flag, yet the engine still applies the multiplier. Review ref: `0012_locality_land_value.sql`.
**Approach:** Review suggests: add the prefectural land survey and transaction prices; honour the fallback flag.
**Done so far:** The fallback flag reaches the engine (`feature-store.ts`) but is used only for the card label (`confidenceOf` in `recommend.ts`); `modelledRent` applies the multiplier at any distance. The engine part is buildable; densifying needs the L02 survey file.

### D11 — No family or daily-life infrastructure
**Status:** open
**Problem:** There is no daycare, no split between school levels, hospitals are lumped with pharmacies, and there are no gyms or libraries. 11,239 landmark POIs feed only lookup. Review ref: `scripts/src/import-osm.ts`.
**Approach:** Review suggests: MLIT school, medical and welfare layers; ward nursery waitlist data; school catchment polygons.

### D12 — No demographics, building age, hills or crowding
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** There is no data on demographics, foreign-resident share, building age, hills or crowding. Population columns exist but aren't loaded. Review refs: `0016_people.sql`, `feature-store.ts`.
**Approach:** Review suggests: e-Stat small-area census tables, PLATEAU building age (share built before 1981), the GSI elevation model for slope, MLIT line crowding rates.
**Done so far:** `population` is loaded (D5). Density and persons per household are in the view but not loaded. Age and nationality need an e-Stat CSV; building age, slope and crowding are deferred.

### D13 — OSM bias
**Status:** open
**Problem:** Missing tags count as zero. Late-night is 0 for 28% of localities because only 13% of restaurants have opening hours, there are 297 near-duplicate POIs, and counts use straight 800 m circles. Review ref: `derive.ts`.
**Approach:** Review suggests: null when tag coverage is low, dedup, walking isochrones, a second source per category.

### D14 — Quietness is a proxy blend
**Status:** open
**Problem:** Quietness is 0.5 zoning + 0.3 road and rail exposure + 0.2 bars. It has no traffic volume, train frequency or flight paths (Haneda approach). Review ref: `0013_locality_quiet_parts.sql`.
**Approach:** Review suggests: published road, rail and airport noise data; validate against hand-labelled areas.

### D15 — Manual, full-replace refresh
**Status:** open
**Problem:** Refresh is manual and full-replace, the feature store is cached for the process lifetime, and there is no freshness gate. Review refs: `data-refresh.ts`, `feature-store.ts`.
**Approach:** Review suggests: scheduled, incremental refresh; a data release id; a staleness alert.

### D16 — Thin provenance
**Status:** open
**Problem:** Access confidence is a constant `low`, and the agent loads only 28 of 53 `area_features` columns. Review refs: `feature-store.ts`, `0011_agent_schema.sql`.
**Approach:** Review suggests: source, vintage and confidence per feature, exposed to the agent and the UI.

### D17 — Feature table design
**Status:** open
**Problem:** The view only appends columns and has no version. Locality ids are hashes of the Japanese name rather than the national town code (KEY_CODE). Review refs: migrations 0011–0016.
**Approach:** Review suggests: a versioned feature table keyed on the national town code; a long-format `locality_feature(feature, value, source, version)`.

### D18 — No area similarity or alias layer
**Status:** partly fixed (as of commit 42fcf1a, by the high round; the rest is planned)
**Problem:** There is no neighbourhood alias table and no area similarity, which is why "like Shimokitazawa" fails (no such locality; only 北沢, 代沢 and 上北沢). Review ref: lookup in `api/src/agent/tools.ts`.
**Approach:** Review suggests: a neighbourhood alias table (station and colloquial names mapped to localities) and area embeddings for "places like X".
**Done so far:** H2a (`areasAroundStation`, `api/src/agent/tools.ts`) maps a station-named neighbourhood to its localities, and H2b (`romanizedKey`, `api/src/routes/lib/text-ranking.ts`) matches romaji spellings, so "Shimokitazawa" now finds 北沢, 代田 and 代沢 (`like_shimokitazawa` 5/5). There is still no alias table for colloquial names and no area similarity.

### D19 — data:validate checks existence and ranges only
**Status:** open
**Problem:** `data:validate` checks existence and ranges only, so it would catch none of D1–D13. Review ref: `scripts/src/data-validate.ts`.
**Approach:** Review suggests: plausibility checks: known journeys, rent against listings, ring integrity, population greater than 0.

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
