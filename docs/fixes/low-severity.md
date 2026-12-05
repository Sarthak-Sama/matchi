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

The architecture review ('Matchi agent: architecture and harness review', https://claude.ai/artifact/U1NFK7oKQat38eLbQvbgiR, dated 2026-11-26) lists 9 low-severity findings: 4 harness (H17–H20), 1 data (D20) and 4 UX (UX17–UX20). They are recorded below as written in the review, with **Status: open**. Code references are the review's and predate the high and medium rounds; treat them as hints.

Work happens on branch `feat/low-severity-fixes` (worktree `/Users/yato_sar/projects/matchi-low`). The plan is at `~/.claude/plans/low-severity-fixes.md`. Each entry is updated in the commit that changes it.

While a finding is open, **Approach** holds the review's suggested direction, marked as such.

## Harness

### H17 — Retention and privacy
**Status:** partly fixed (API as of commit dcdffcd; the web part is wave 2)
**Problem:** The 7-day TTL ran only when a session was created, rows were rewritten whole, and users could not delete their data. Review refs: `agent/session.ts:166-173`.
**Approach so far:** `api/src/routes/agent-retention.ts` (new): `DELETE /v1/agent/sessions/:id` and the daily cron route `GET /v1/agent/cleanup` (`api/vercel.json`). Details in the final entry.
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
**Status:** partly fixed (data as of commit 1abfc68; served in wave 2)
**Problem:** Items planned in FUTURE-METRICS.md were all reported missing: hills, crowding, land-price trend, hazard, last train, walking isochrones. Review refs: `docs/FUTURE-METRICS.md`.
**Approach so far:** `locality_land_trend` (migration 0050) loaded by `pnpm import:land-trend`; `docs/FUTURE-METRICS.md` has a status table and a ranking. Details in the final entry.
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
**Status:** partly fixed (live region as of commit 62cf351; the 12 px sweep follows wave 2)
**Problem:** The whole chat log was one live region, and many labels were 10–11px. Review refs: `Chat.tsx:97`.
**Approach so far:** `Chat.tsx` no longer marks the log `aria-live`; one visually hidden polite region holds the newest assistant message, set when streaming ends.
### UX19 — Two confidence vocabularies, no "what changed"
**Status:** fixed (as of commit 62cf351)
**Problem:** The chat said "N% chance of being best" while the cards said "Strong match" (with the chance only in a tooltip), and nothing visible said what changed after an update. Review refs: `loop.ts:128`, `lib/reply.ts:73`.
**Done before this round:** UX9 (medium) replaced the match words with relative ones, and `useRankChanges` already built a summary, but only for a screen-reader region.
**Approach:**
- One vocabulary: cards show "{N%} chance it's your best fit" (`AreaCard.tsx`), with the match word kept as a prefix on cards other than #1; the loop's fallback sentence and the prompt use the same words (H19 entry). `chanceLabel` (`web/app/agent/lib/derive.ts`) rounds to a whole percent like the chat (`toPercent`), and says "less than 1%" below 0.5%.
- `describeShortlistChange(prev, next)` (`derive.ts`, pure): "New #1: X. Added: A, B and 1 more. Dropped: C.", else "Same places, new order." `useRankChanges.ts` uses it and takes the session id, so a new session does not report a change against the old list (`page.tsx` passes it).
- `ShortlistPane.tsx` shows it under the "Your shortlist" header, muted; that line is the polite live region, so screen readers hear it once.
**Why this approach:** One rounding rule and one phrase on both surfaces, so a person can match the chat to the card. Naming entries and exits answers "what changed" directly; a diff of scores was rejected as engine detail.
**Verification:** `derive.test.ts`: new #1, entries, exits with "and N more", and "Same places, new order" (13 tests in the file pass).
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