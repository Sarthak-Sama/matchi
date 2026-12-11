# Low-severity findings

Entry template (same as in `README.md`):

```
### <ID> — <short title>
**Status:** open | fixed | fixed — needs deploy step | blocked on input — code complete (as of commit <sha>)
**Problem:** 2–4 sentences, concrete.
**Approach:** what was built, as bullets, with file paths.
**Why this approach:** the reasoning, and the alternative rejected.
**Verification:** how it was checked, with measured numbers.
**Open items:** only if any.
```

The architecture review ('Matchi agent: architecture and harness review', https://claude.ai/artifact/U1NFK7oKQat38eLbQvbgiR, dated 2026-11-26) lists 9 low-severity findings: 4 harness (H17–H20), 1 data (D20) and 4 UX (UX17–UX20). They were first recorded as written in the review, with **Status: open**, and each entry was updated in the commit that changed it. Code references are the review's and predate the high and medium rounds; treat them as hints.

Work happens on branch `feat/low-severity-fixes` (worktree `/Users/yato_sar/projects/matchi-low`). The plan is at `~/.claude/plans/low-severity-fixes.md`. Each entry is updated in the commit that changes it.

## Round summary

Status of all 9 findings after this round (2026-12-06). The word is read from each entry's Status line. Five were open and four were partly fixed by the earlier rounds (H18, H19, H20, UX19, and D20, most of whose metrics the medium round had built). All nine were built in this round; none needed an input from the owner. Three need a deploy step.

Counts: 9 fixed (H17, H19 and D20 need a deploy step), 0 partly fixed, 0 blocked on input, 0 deferred.

| ID | Finding | Status |
| --- | --- | --- |
| H17 | Retention and privacy | fixed (deploy step: `CRON_SECRET`) |
| H18 | Raw error text and one error code | fixed |
| H19 | Budget in model calls, no token cap | fixed (deploy step: migration 0051) |
| H20 | Two-connection pool | fixed |
| D20 | Planned metrics still missing | fixed (deploy step: migration 0050 and `import:land-trend`) |
| UX17 | Mobile shortlist behind a pill | fixed |
| UX18 | Accessibility: one live region, small labels | fixed |
| UX19 | Two confidence vocabularies, no "what changed" | fixed |
| UX20 | Two empty states, bare anchor refusal | fixed |

Commits: b14bb9f (findings recorded), dcdffcd (api), 1abfc68 (data), 62cf351 (web), 982e3f9 (log, wave 1), 8559891 (land trend served, delete conversation, 12 px), 7297524 and 072ae07 (log, wave 2), f2cb99b (notes on earlier entries), 8ebbde3 (smoke test wording), 66b8926 (fixes from the branch review).

Checks at the end of the round: full suite with `DATABASE_URL` unset 933 passed, 78 skipped (baseline 909 / 76; the extra skips are the new database tests); the touched integration tests on `tokyo_low` pass; `pnpm typecheck` and `pnpm lint` pass; `data:validate` on `tokyo_low` passes; the Playwright smoke test passes 4 of 4 on port 4101. The engine (`shared/src/engine`) is unchanged, so the sim baseline was not rerun.

While a finding is open, **Approach** holds the review's suggested direction, marked as such.

## Harness

### H17 — Retention and privacy
**Status:** fixed — needs deploy step (API as of commit dcdffcd, web as of commit 8559891)
**Problem:** The 7-day TTL ran only when a session was created, rows were rewritten whole, and users could not delete their data. Review refs: `agent/session.ts:166-173`.
**Approach:**
- `api/src/routes/agent-retention.ts` (new):
  - `DELETE /v1/agent/sessions/:id` deletes the session's rows in `public.agent_sessions`, `public.session_outcomes` and `public.agent_events` in one statement (CTEs; `DbPool` exposes only `query`), so a failure cannot leave an outcome behind. 204, also when nothing existed; a non-UUID id is a 400. While a turn holds the session's lease it deletes nothing and answers 409 `SESSION_BUSY` (branch review: a turn finishing after the delete would otherwise save into nothing and write an orphan event).
  - `GET /v1/agent/cleanup` runs the 7-day TTL delete (the same statement `PgSessionStore.create` runs, `SESSION_TTL_DAYS`) and returns `{ deleted }`. It needs `Authorization: Bearer <CRON_SECRET>` (compared in constant time): 401 when wrong or missing, 503 `CLEANUP_NOT_CONFIGURED` when `CRON_SECRET` is unset.
  - `api/vercel.json`: a Vercel Cron on that path at 03:00 UTC daily. `CRON_SECRET` is an optional variable in `api/src/config.ts`.
- Web: `agentApi.deleteSession(id)` (`web/app/agent/lib/client.ts`); `deleteConversation()` (`lib/useAgent.ts`) deletes on the server, then forgets this browser's stored session id, brief and pinned and hidden lists (`forgetSession`); a failure keeps the session and shows a toast. `AgentHeader.tsx` has a "Delete chat" button that opens a confirm panel ("Delete this conversation?", cannot be restored) with the retention note "Chats are kept for 7 days after your last message, then deleted."; `page.tsx` then runs the existing Start over path, so there is one way to begin afresh.
- The cron cleanup deletes only `agent_sessions` rows. Outcomes (consented, R15) and events (telemetry) outlive the session on purpose, as migrations 0020 and 0038 state; a person's own delete removes all three.
- Rows are still rewritten whole on each save. Measured on `tokyo_low` (249 rows): average row 9,325 bytes (`pg_column_size`, maximum 14,914), of which `turns` averages 1,067 bytes. At that size a partial update would save little, so it was left.
**Why this approach:** Deletion keyed by the session id needs no account: the id is already the capability every session route uses. A scheduled job makes the 7-day promise true even when nobody starts a session. A cleanup script run by hand was rejected: nothing would run it. A database-side schedule (`pg_cron`) was rejected because the API already deploys on Vercel, so its cron needs no database extension.
**Verification:** `agent-retention.test.ts`: the cron route returns 401 with no or a wrong secret, 503 without `CRON_SECRET`, and the deleted count with it; integration on `tokyo_low` (`ALLOW_DESTRUCTIVE_TESTS=1`): rows for two sessions in all three tables, DELETE of one empties its rows and leaves the other's, a repeat DELETE answers 204; a leased session gets 409 and keeps its rows, then deletes once the lease is gone (4 tests pass). The web part is read against the code: typecheck and lint pass.
**Open items:**
- Deploy step: set `CRON_SECRET` in the API's Vercel project (Vercel sends it as the bearer token on cron calls). Without it the route answers 503 and only the opportunistic cleanup on session create runs.
- The delete button and its panel were not checked at phone width; the header was already tight.
### H18 — Raw error text and one error code
**Status:** fixed (as of commit dcdffcd)
**Problem:** Raw error text (Postgres, model HTTP errors) reached the browser, and every failure became TURN_FAILED. Review refs: `agent/loop.ts:279-284`, `agent/tools.ts:615`.
**Done before this round:** The high round already replaced the turn's error text with a fixed message ("Something went wrong answering that."), and the global error handler already answers 500 with a fixed message. What still leaked: the `tool_result` stream event carried the tool's raw error, which for `query_areas` is the Postgres message and for other tools the engine's `err.message`.
**Approach:**
- `api/src/agent/errors.ts` (new): `classifyTurnError(err)` maps a turn failure to `MODEL_TIMEOUT` (`err.name === "TimeoutError"`), `MODEL_UNAVAILABLE` (`ModelHttpError`, `ModelTruncatedError`), `DATABASE_UNAVAILABLE` (a 5-character SQLSTATE, a socket error code, or the pg pool's connect timeout) or `TURN_FAILED`, each with a fixed message (`TURN_ERROR_MESSAGES`).
- `api/src/agent/model-client.ts`: a failed model request throws `ModelHttpError` (with the status) instead of a bare `Error`.
- `api/src/agent/loop.ts`: the catch emits the classified code and its fixed message; `onError` still logs the full error server side, with the session id. `TurnOutcome` carries the new codes, so the `agent_events` turn record says which failure it was.
- `loop.ts`: a failed tool's `tool_result` event sent to the page is `{ code, message: "That step could not be completed." }`. The model's tool message is unchanged: it needs the Postgres text to fix its SQL.
- `web/app/agent/lib/errors.ts`: messages for the three new codes, each with the resend action.
**Why this approach:** The person gets an accurate reason (slow model, model down, data down) without any server text, and the cause stays in the log where it can be acted on. Sanitising only the browser copy of a tool error keeps the model's self-correction on `query_areas` working; stripping the error from the model too was rejected for that reason. A user abort is not a timeout and stays `TURN_FAILED`.
**Verification:** `loop.test.ts`: a database error (`code: "ECONNREFUSED"`) gives `DATABASE_UNAVAILABLE` with its fixed message, a `ModelHttpError(503)` gives `MODEL_UNAVAILABLE`, a `TimeoutError` gives `MODEL_TIMEOUT`, anything else `TURN_FAILED`; a failed `query_failed` tool call's page event holds only the code and the fixed text, while the model's tool message holds the raw message. `model-client.test.ts`: when the retry also fails with HTTP 502, the client throws `ModelHttpError` with status 502. Full suite after wave 1: 932 passed, 77 skipped (baseline 909 / 76).
**Open items:** None.
### H19 — Budget in model calls, no token cap
**Status:** fixed — needs deploy step (as of commit dcdffcd)
**Problem:** The per-turn budget was 7 model calls, raised without a cost review, and there was no per-turn or per-session token cap. Review refs: `agent/loop.ts:13-15`.
**Done before this round:** A global daily token budget exists (`AGENT_DAILY_TOKEN_BUDGET`, `api/src/agent/usage.ts`, high round), and E14 records prompt and completion tokens per model call.
**Approach:**
- Per turn (`api/src/agent/loop.ts`): `MAX_TOKENS_PER_TURN` 80,000 (prompt + completion over every model call of the turn). Once reached, the tool phase ends on the same path as the model-call budget: no more tool rounds, the turn answers with what it has. The 7-call budget stays as a backstop.
- Per session: `MAX_TOKENS_PER_SESSION` 1,200,000. Migration `db/migrations/0051_session_tokens.sql` adds `public.agent_sessions.tokens_used bigint NOT NULL DEFAULT 0`; `AgentSession.tokensUsed` is read in `PgSessionStore.get` and written in `save` (`api/src/agent/session.ts`), and kept by `MemorySessionStore`. A turn on a session at the cap ends with `SESSION_TOKEN_LIMIT` (web: "This chat has used all its allowance. Start a new chat to keep going.", action new chat).
- Yen: with `AGENT_YEN_PER_MTOK_INPUT` and `AGENT_YEN_PER_MTOK_OUTPUT` set, the turn record carries `costYen` (null otherwise). The caps are overridable with `AGENT_MAX_TOKENS_PER_TURN` and `AGENT_MAX_TOKENS_PER_SESSION` (`api/src/config.ts`, read once in `routes/agent.ts` through `turnLimitsFrom`).
- The fallback sentence now says "N% chance it's your best fit" (UX19).
**Why this approach:** Tokens are what is paid for; a call count lets one very long call cost as much as seven. The caps come from E14's measurements: per-turn p95 was 25–54k across personas, so 80k only stops a runaway turn, and 40 turns (the session turn limit) at the highest mean of about 27k is 1.08M, under 1.2M. A yen budget was rejected as the enforcement unit: the price depends on the model and provider, so it is configured, recorded and reported, and tokens stay the unit that is capped.
**Verification:** `loop.test.ts`, with a 100-token turn cap and a 1,000-token session cap: after 60 then 120 tokens the second call's tools are not run, the turn still answers without an error, `tokensUsed` is 120 and `costYen` is 1.6 at ¥10,000 / ¥30,000 per million; without prices `costYen` is null; a session with `tokensUsed` 1,000 gets `SESSION_TOKEN_LIMIT` and no model call. `session.test.ts`: `tokens_used` round-trips through save and get. `config.test.ts` covers the new variables.
**Open items:**
- Deploy step: run migration 0051 on production. Until it runs, `PgSessionStore` cannot read or write `tokens_used`.
- Prices are not set anywhere yet. Set the two `AGENT_YEN_PER_MTOK_*` variables in Vercel to record cost in yen.
- "Continue in a new chat" (`forkSession`) starts the copy at 0 tokens, so the per-session cap resets on a fork; only the daily budget bounds repeated forking. Left as is: a fork is a new conversation the person chose.
### H20 — Two-connection pool
**Status:** fixed (as of commit dcdffcd)
**Problem:** The main pool allowed 2 connections by default, shared between sessions, lookups and a held query_areas connection, so concurrent turns could starve each other. Review refs: `config.ts:23`, `agent/tools.ts:605-627`.
**Done before this round:** `query_areas` already runs on its own single-connection pool of the read-only role (`createAgentReadPool`, `api/src/application.ts`), so it no longer holds a main-pool connection.
**Approach:**
- `api/src/config.ts`: `DATABASE_POOL_MAX` defaults to 5 (maximum 20, was 2 and 10). The comment explains that Neon's pooler (PgBouncer, transaction mode) accepts many client connections, so a bigger per-instance pool is safe behind it.
- `api/src/pool-warning.ts` (new), called from `app.ts` and `server.ts`: in production, a warning when the pool is above 2 and the database host is not a `-pooler` host.
**Why this approach:** The local `.env` already points at the Neon `-pooler` host, so the bigger pool is the cheap half of the review's suggestion; the separate pool for agent reads was already there. A dedicated pool for every route was rejected: each holds idle connections across many serverless instances.
**Verification:** Throwaway script against `tokyo_low`: 30 bursts of 6 concurrent turn-shaped query sequences, 1,260 queries per configuration.

| Emulated round-trip | p95 connection wait, max 2 | max 5 |
| --- | --- | --- |
| 0 ms (local) | 0.8 ms | 0.1 ms |
| 10 ms (like Neon) | 38.3 ms | 11.0 ms |

At 10 ms the p50 wait went from 24.0 ms to 0.2 ms and the p95 turn time from 354 ms to 119 ms. `config.test.ts`: the default is 5, and the warning fires for a non-pooler host in production.
**Open items:** Check that production's `DATABASE_URL` uses the `-pooler` host (the warning will say so in the logs if not).
## Data

### D20 — Planned metrics still missing
**Status:** fixed — needs deploy step (data as of commit 1abfc68, served as of commit 8559891)
**Problem:** The review reported every item planned in `docs/FUTURE-METRICS.md` as missing: hills, crowding, land-price trend, hazard, last train, walking isochrones. Review refs: `docs/FUTURE-METRICS.md`.
**Done before this round:** Most of the list had been built since the review: slope (D12, migration 0036), line crowding as a fact (R9, 0037), last train for Toei and JR East (R9), hazard as the Tokyo earthquake rank, fire and flood (D10, 0022), and street-network walk catchments (D13, 0035). The land-price trend was the one item still entirely missing.
**Approach:**
- `docs/FUTURE-METRICS.md`: a status table of all nine deferred metrics (done / partly, with what built each), a status line on every section, and the remaining items ranked against the review's D1–D12, one line of reasoning each: last train for the rest of the network (waits for the ODPT token, D1), direct-ride reach, J-SHIS liquefaction and shaking, crowding per station in the score, two-sided weights, catchment deduplication.
- Land-price trend:
  - The L01 file already carries every survey point's price for each year 1995–2026 (`L01_074`…`L01_105`, 0 = not surveyed), so no multi-year download was needed. The importer checks that `L01_105` equals the current price `L01_008` before using the mapping; it held for all 2,560 points.
  - Migration `db/migrations/0050_locality_land_trend.sql`: `locality_land_trend(locality_id, change_1y_pct, change_5y_pct, change_10y_pct, point_count, farthest_point_m, source, vintage)`. `farthest_point_m` is 0 only when every point used lies inside the locality; the sheet says "nearby" otherwise. (It was `nearest_point_m` until the branch review: with one point inside and two outside, that read 0 and the sheet wrongly said "in this area".)
  - `scripts/src/import-land-trend.ts` (`pnpm import:land-trend`): residential points only; per point the change over 1, 5 and 10 years (a span is skipped when either year is 0); per locality the median over points inside its polygon, or with fewer than two inside the nearest three within 1.5 km; otherwise no row. Full reload.
  - `data-validate.ts`: coverage under 80% warns; a change outside −60…+200% fails.
  - Served like slope (D12): `mergeLandTrend` in `api/src/agent/feature-store.ts` (its own query, empty when the table is missing; `agent.area_features` and the feature schema version are untouched); `areaProfileOf` adds `landTrend` (`shared/src/contracts/area-profile.ts`, with `fromNearbyPoints`); `lookup` returns `land_trend`; the area sheet (`AreaLife.tsx`, `landTrendSentence`) says e.g. "Land prices: up 50% over 5 years (median of 3 survey points in this area)." with a note that it is land-survey data, not rents. It is a fact, not a score term.
**Why this approach:** The review asked for a ranking; most items were already built, so the doc now says so and ranks what is left. The land trend was cheap because the data was already on disk. It is shown, not scored: a rising land price can mean a place improving or one getting dearer, and no evidence says which way a person weighs it. A trend of rents was rejected: there is no rent history.
**Verification:** `import-land-trend.test.ts` (5 tests: a 0 year skips the span, the 5-year change, the per-locality median, and the nearest-points fallback, whose farthest distance is 600 m with one point inside); `feature-store.test.ts`: the merge by locality id and the missing table. Real data on `tokyo_low`: 914 of 937 localities (97.5%) from 1,566 residential points; 211 from two or more points inside, 703 from the fallback. 5-year change p5 17.8%, p25 24.7%, p50 34.6%, p75 42.5%, p95 50.9% (min 10.7%, max 82.3%). Ward medians of the 5-year change: Minato 47.3%, Chiyoda 41.6%, Shibuya 41.2%, Adachi 24.6%, Katsushika 19.4%. Example: 三田 (Minato) +50.2% from 3 points inside. `data:validate` passes.
**Open items:**
- Deploy step: run migration 0050, then `pnpm import:land-trend` against production (by default it reads `data/staged/mlit/l01-26-tokyo.geojson`, a GeoJSON of `data/raw/mlit/L01-26_13_GML.zip` that exists locally but that no repo script writes; `--file` takes any L01 GeoJSON with the yearly columns). The API tolerates the table being missing or empty.
- 703 of 914 localities use the nearest-points fallback (one residential survey point per few localities), so many neighbours share a value. The sheet says "nearby" for those.
- The ranked items remain unbuilt; they are the next data work, not part of this finding.
## UX (`web/app/agent/`)

### UX17 — Mobile shortlist behind a pill
**Status:** fixed (as of commit 62cf351)
**Problem:** On mobile the shortlist was only reachable through a pill, and the adjust chips were hidden while the keyboard was up. Review refs: `page.tsx:108-162`, `Chat.tsx:249`.
**Approach:**
- `web/app/agent/components/ChatShortlistCard.tsx` (new): under `lg`, a card in the chat with the top 3 (name, rent and commute with the formatters `AreaCard` uses: `areaName`, `rentRangeLabel`, `minutesRangeLabel`) and "See all N", which opens the shortlist sheet. It sits after the conversation and before the active question, and is hidden while a reply streams.
- `web/app/agent/page.tsx` renders it only when there is a brief and a shortlist (`count > 0`).
- `Chat.tsx`: the adjust chips are no longer hidden while the text box has focus (the `focused` state is gone); they are one horizontally scrolling row on phones and wrap from `sm` up.
**Why this approach:** The answer is visible where the person is reading, and the full list stays one tap away. The pill was kept beside the card: it carries the "↑ new #1" cue and is the way into the sheet when the list is empty. Merging them was considered and rejected for that reason.
**Verification:** Typecheck and lint pass. Read against the code; no test covers the card. The Playwright smoke test (`e2e/agent.spec.ts`) uses the `chat-log` test id only to find text, so it does not depend on the removed attribute.
**Open items:** Not checked in a phone-sized browser.
### UX18 — Accessibility: one live region, small labels
**Status:** fixed (live region as of commit 62cf351, 12 px minimum as of commit 8559891)
**Problem:** The whole chat log was one live region, so screen readers re-read streamed fragments, and many labels were 10–11px. Review refs: `Chat.tsx:97`.
**Approach:**
- `Chat.tsx`: the log (`data-testid="chat-log"`) is no longer `aria-live`. One visually hidden `aria-live="polite"` paragraph holds the newest assistant message, set once when streaming ends.
- The shortlist's "what changed" line is its own polite region (UX19); the old separate screen-reader copy was removed so it is heard once.
- 12 px minimum: all 31 uses of `text-[10px]` and `text-[11px]` under `web/app/agent` (11 files) are now `text-xs` (12px). New text in this round uses `text-xs` or larger.
**Why this approach:** A person using a screen reader hears each finished reply once, not each delta or the whole log again. Tailwind's `text-xs` is the smallest step of the scale already in use, so no new size was added.
**Verification:** `grep` finds no `text-[10px]`, `text-[11px]` or smaller arbitrary size under `web/app/agent`. Typecheck and lint pass. The Playwright smoke test does not depend on the log's `aria-live`. Not checked with a screen reader.
**Open items:** Some dense rows (card footers, the header) grew by 1–2px and were not checked at phone width.
### UX19 — Two confidence vocabularies, no "what changed"
**Status:** fixed (as of commit 62cf351)
**Problem:** The chat said "N% chance of being best" while the cards said "Strong match" (with the chance only in a tooltip), and nothing visible said what changed after an update. Review refs: `loop.ts:128`, `lib/reply.ts:73`.
**Done before this round:** UX9 (medium) replaced the match words with relative ones, and `useRankChanges` already built a summary, but only for a screen-reader region.
**Approach:**
- One vocabulary: cards show "{N%} chance it's your best fit" (`AreaCard.tsx`), with the match word kept as a prefix on cards other than #1; the loop's fallback sentence and the prompt use the same words (H19 entry). `chanceLabel` (`web/app/agent/lib/derive.ts`) rounds to a whole percent like the chat (`toPercent`), and says "less than 1%" below 0.5%.
- `describeShortlistChange(prev, next)` (`derive.ts`, pure): "New #1: X. Added: A, B and 1 more. Dropped: C.", else "Same places, new order." `useRankChanges.ts` uses it and takes the session id, so a new session does not report a change against the old list (`page.tsx` passes it).
- `ShortlistPane.tsx` shows it under the "Your shortlist" header, muted; that line is the polite live region, so screen readers hear it once.
**Why this approach:** One rounding rule and one phrase on both surfaces, so a person can match the chat to the card. Naming entries and exits answers "what changed" directly; a diff of scores was rejected as engine detail.
**Verification:** `derive.test.ts`: new #1, entries, exits with "and N more", and "Same places, new order" (13 tests in the file pass). The Playwright smoke test (`web/e2e/agent.spec.ts`) expected the old top-card word "Best fit so far" and failed (2 of 4); it now expects "chance it’s your best fit", and all 4 pass (port 4101).
**Open items:** None.
### UX20 — Two empty states, bare anchor refusal
**Status:** fixed (as of commit 62cf351)
**Problem:** The empty state ("Nothing fits every limit yet.") appeared both in the shortlist and in the question area, and an out-of-coverage anchor got only "Place not accepted: {server message}". Review refs: `ShortlistPane.tsx:139`, `ProfileForm.tsx:343`.
**Approach:**
- `ShortlistPane.tsx` keeps the one empty state. The first relax option that frees at least one area is a full-width primary button; the others sit under "Or".
- `QuestionTurn.tsx` no longer repeats it; it says "Your shortlist shows which limit to loosen."
- `ProfileForm.tsx`: a refused anchor shows the place name, why it was refused, and what to do ("Try a station or address inside Tokyo's 23 wards."). The text is fixed per refusal reason, because the server's messages carry coordinates and ids.
**Why this approach:** One place owns the "nothing fits" state, and it already holds the options, so the best one is pre-picked there. Moving the relax buttons into the question area was rejected: on mobile that would split them from the list they change.
**Verification:** Typecheck and lint pass; read against the code. No test covers the components.
**Open items:** None.
## Cleanup

A behaviour-preserving pass over this round's code: one home per concept, no nested ternaries or conditional spreads, no finding ids in code.

- API: deleting and expiring sessions live in `agent/session.ts`. `PgSessionStore.create` and the cron route call the same `deleteExpiredSessions`, and `routes/agent-retention.ts` only handles HTTP.
- API: `AgentSession.tokensUsed` is required, so every `?? 0` on it is gone.
- API: `TurnLimits.prices` is one value, or null when no prices are set, and replaces the two optional prices and the conditional spreads.
- API: the session-token and turn limit messages live in `agent/errors.ts` with the other turn messages.
- API: `warnIfPoolTooLarge` in `db.ts` is called once from `buildApp`. `pool-warning.ts` and the duplicate calls in `app.ts` and `server.ts` are removed.
- API: `landTrendFact` is extracted from `dailyLifeOf` in `tools.ts`.
- Shared: `SESSION_TTL_DAYS` is exported from `contracts/outcome.ts` and used by the API and by the header's retention sentence.
- Land trend: "from nearby points" means one thing everywhere: a used point lies outside the area (`farthestPointM > 0`). The importer log, the API and the docs agree.
- Land trend: the importer reuses `median` from `import-transit/travel-stats.ts`. `nearestInRange` is extracted, `LocalityTrend extends PointChanges`, and the insert query uses real column names.
- Web: `AgentHeader` has one button class, a `DeleteConfirm` component and a `toggleDelete` function.
- Web: the three resend errors in `lib/errors.ts` read from one `RESEND_MESSAGES` record.
- Web: `Chat` tracks streaming with one ref, which drives both the announcement and the refocus.
- Web: `commuteLabel` in `lib/derive.ts` replaces the copies in `ChatShortlistCard`, `AreaFacts` and `share.ts`.
- Web: `RelaxList` owns the "best option first, then Or" layout and exports `relaxLimitLabel`. `ShortlistPane` just renders it, and `applyRelax` uses one computed key.
- Web: `useRankChanges` takes a required session id and is a flat effect with a `clear()` helper.
- Web: `AreaLife` lists the hills-and-buildings sentences instead of chaining null checks, using `SPAN_PREFERENCE`, `plural` and `describeMove`.
- Web: finding ids and restating comments are removed from `client.ts`, `useAgent.ts`, `AgentHeader.tsx`, `QuestionTurn.tsx` and migrations 0050 and 0051.

**Verification:** `pnpm typecheck`, `pnpm lint` and `pnpm test` pass across the worktree: 933 tests passed and 78 skipped. The skips are DB-backed tests, which were not run. Playwright e2e was not run.
