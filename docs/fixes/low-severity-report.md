# Low-severity round: report

Branch `feat/low-severity-fixes`, worktree `/Users/yato_sar/projects/matchi-low`, branched from `feat/medium-severity-fixes` at 1e348fa. Nothing is merged or pushed. Database work ran on the local `tokyo_low` (a copy of `tokyo`); production and Neon were not touched. The full record, with reasoning and numbers per finding, is in `docs/fixes/low-severity.md`; the plan is at `~/.claude/plans/low-severity-fixes.md`.

## The 9 findings

| ID | Result | One line |
| --- | --- | --- |
| H17 | fixed, deploy step | "Delete chat" removes the session, its outcome and its events (409 while a reply is being written); a daily Vercel Cron enforces the 7-day TTL; the delete panel states the retention. |
| H18 | fixed | Turn failures are `MODEL_TIMEOUT`, `MODEL_UNAVAILABLE`, `DATABASE_UNAVAILABLE` or `TURN_FAILED` with fixed text; the page gets only a code for a failed tool, and the full error stays with the model and the server log. |
| H19 | fixed, deploy step | 80k-token cap per turn and 1.2M per session (`agent_sessions.tokens_used`), `SESSION_TOKEN_LIMIT` in the UI, `costYen` on the turn record when prices are set. |
| H20 | fixed | Pool default 5 (max 20) behind the Neon pooler, with a startup warning for a non-pooler host; `query_areas` already had its own pool. |
| D20 | fixed, deploy step | FUTURE-METRICS now shows what is built (most of it was) and ranks what is left; the missing land-price trend is built from the L01 yearly prices and shown on the area sheet and in `lookup`. |
| UX17 | fixed | A top-3 card in the chat on phones, with "See all N"; the adjust chips stay usable while the keyboard is up. |
| UX18 | fixed | Only the newest finished reply is announced; no text under 12 px remains in `web/app/agent`. |
| UX19 | fixed | Cards and chat both say "N% chance it's your best fit" (whole percent); a visible "what changed" line names the new #1 and the places added and dropped. |
| UX20 | fixed | One "nothing fits" state with the best relax option as the main button; a refused place says why and what to try. |

Counts: 9 fixed (3 of them need a deploy step), 0 partly fixed, 0 blocked, 0 deferred.

## Measured numbers

- H20, pool (30 bursts of 6 concurrent turn-shaped query sequences on `tokyo_low`, 10 ms emulated round trip): p95 connection wait 38.3 ms at max 2 against 11.0 ms at max 5; p50 24.0 ms against 0.2 ms; p95 turn time 354 ms against 119 ms. With no emulated latency: 0.8 ms against 0.1 ms.
- H19, caps against E14's measurements: per-turn p95 was 25–54k tokens, so the 80k cap only stops a runaway turn; 40 turns at the highest mean of ~27k is 1.08M, under the 1.2M session cap.
- H17, row size (249 sessions on `tokyo_low`): 9,325 bytes on average (max 14,914), of which turns are 1,067 bytes; whole-row saves were kept for that reason.
- D20, land trend on `tokyo_low`: 914 of 937 localities (97.5%) from 1,566 residential survey points; 211 from points inside the locality, 703 from nearby points. 5-year change p5 17.8%, p50 34.6%, p95 50.9%. Ward medians: Minato 47.3%, Chiyoda 41.6%, Shibuya 41.2%, Adachi 24.6%, Katsushika 19.4%.
- Tests: full suite 933 passed, 78 skipped with `DATABASE_URL` unset (baseline 909 / 76); the touched integration tests on `tokyo_low` pass; `pnpm typecheck` and `pnpm lint` pass; `data:validate` passes; the Playwright smoke test passes 4 of 4 on port 4101 after updating its expected top-card wording. The engine is unchanged, so the sim baseline was not rerun.
- Branch review (one read-only reviewer): no serious bugs. Three narrow ones were real and are fixed in 66b8926: the delete could land under an in-flight turn, the land trend said "in this area" when two of three points were outside, and the rank badges could stick after a new session.

## Input needed from you

No finding is blocked. Three deploy steps need your production access:

1. **`CRON_SECRET`** in the API's Vercel project (any long random string). Without it the daily cleanup route answers 503, and only the old cleanup on session create runs.
2. **Migration 0051** (`agent_sessions.tokens_used`) on production before this API deploys. The session store reads and writes the column.
3. **Migration 0050**, then `pnpm import:land-trend` against production. It reads `data/staged/mlit/l01-26-tokyo.geojson` by default, a file that exists locally but that no repo script writes; `--file` takes any L01 GeoJSON. The API works without the table.

Optional: set `AGENT_YEN_PER_MTOK_INPUT` and `AGENT_YEN_PER_MTOK_OUTPUT` to record each turn's cost in yen, and check that production's `DATABASE_URL` uses the `-pooler` host (the new startup warning says so if not).

## Not checked

- No browser check at phone width: the in-chat top-3 card, the header's new "Delete chat" button and the slightly larger text in dense rows. Claude in Chrome was not available; the Playwright smoke test runs at desktop size.
- No screen-reader check of the new live regions.

## Commits

b14bb9f, dcdffcd, 1abfc68, 62cf351, 982e3f9, 8559891, 7297524, 072ae07, f2cb99b, 8ebbde3, 66b8926, and the commit that adds this report.
