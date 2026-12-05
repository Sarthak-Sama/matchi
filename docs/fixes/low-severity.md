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
**Status:** open
**Problem:** The 7-day TTL runs only when a session is created, rows are rewritten whole, and users can't delete their data. Review refs: `agent/session.ts:166-173`.
**Approach (review's suggestion):** A scheduled cleanup job, a delete endpoint, and a retention note in the UI.

### H18 — Raw error text and one error code
**Status:** open
**Problem:** Raw error text (Postgres, model HTTP errors) reaches the browser, and every failure becomes TURN_FAILED. Review refs: `agent/loop.ts:279-284`, `agent/tools.ts:615`.
**Approach (review's suggestion):** Typed error codes; keep error details in server logs only.

### H19 — Budget in model calls, no token cap
**Status:** open
**Problem:** The budget was raised to 7 model calls without a cost review; there is no per-turn or per-session token cap. Review refs: `agent/loop.ts:13-15`.
**Approach (review's suggestion):** Budgets in tokens and yen, not call counts.

### H20 — Two-connection pool
**Status:** open
**Problem:** The pool allows 2 connections by default, shared between sessions, lookups and a held query_areas connection, so concurrent turns can starve each other. Review refs: `config.ts:23`, `agent/tools.ts:605-627`.
**Approach (review's suggestion):** A bigger pool through the Neon pooler, or a separate pool for agent reads.

## Data

### D20 — Planned metrics still missing
**Status:** open
**Problem:** Items planned in FUTURE-METRICS.md are all still missing: hills, crowding, land-price trend, hazard, last train, walking isochrones. Review refs: `docs/FUTURE-METRICS.md`.
**Approach (review's suggestion):** Rank them against D1–D12.

## UX (`web/app/agent/`)

### UX17 — Mobile shortlist behind a pill
**Status:** open
**Problem:** On mobile the shortlist is behind a pill, and the adjust chips are hidden while the keyboard is up. Review refs: `page.tsx:108-162`, `Chat.tsx:249`.
**Approach (review's suggestion):** A top-3 summary card inside the chat.

### UX18 — Accessibility: one live region, small labels
**Status:** open
**Problem:** The whole chat log is one live region, and many labels are 10–11px. Review refs: `Chat.tsx:97`.
**Approach (review's suggestion):** Limit announcements to the newest message; set a 12px minimum.

### UX19 — Two confidence vocabularies, no "what changed"
**Status:** open
**Problem:** Chat says "N% chance of being best" while cards say "Strong match", and nothing says what changed after an update. Review refs: `loop.ts:128`, `lib/reply.ts:73`.
**Approach (review's suggestion):** A "what changed" line under the shortlist header.

### UX20 — Two empty states, bare anchor refusal
**Status:** open
**Problem:** The empty state appears twice, and an out-of-coverage anchor gets only "Place not accepted". Review refs: `ShortlistPane.tsx:139`, `ProfileForm.tsx:343`.
**Approach (review's suggestion):** One empty state with the best relax option pre-picked.
