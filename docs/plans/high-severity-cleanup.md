# High-severity code cleanup

The high-severity round (`dacce10..fc3d624`, 117 code files, about 7.8k lines) fixed real problems but left the code harder to read than it should be. A strict code-quality review (thermo-nuclear standard) of the current state of those files found 87 structural problems across five areas. This plan fixes them without changing behavior.

Branch: `feat/high-severity-cleanup`, cut from `feat/medium-severity-fixes` at `39d71a9`. Worktree: `../matchi-high-cleanup`. The medium round continues in the main worktree; this branch is merged into it when done.

## The standard

- Pure refactor. Same outputs, same HTTP and SSE contracts, same DB schema, same CLI flags, same user-facing strings. The engine stays bit-for-bit identical: keep floating-point operation order and RNG call order.
- Code reads like a senior engineer wrote it by hand: direct, boring, small functions, good names.
- No nested ternaries. No clever one-liners. No identity wrappers or pass-through layers.
- No file over 1000 lines. Flat, obvious file layout.
- No comments, except one that explains a why the code cannot say (an external constraint, a numerical subtlety, a deliberate oddity). Finding IDs (H1, D7, R4, UX11, P3 and so on) never appear in code or test titles. Section-label comments, narration and JSDoc that repeats a signature go.
- Applied migrations and files under `data/` are not edited.
- Tests: keep the existing ones passing; add a test only where a refactor moves untested logic that matters (for example the `useAgent` reducer). Test titles lose finding IDs.

## Findings

The full findings, with locations and remedies, are in the five review files (scratchpad, `review-{engine,api,data,eval,web}.md`). Summary:

**Engine (`shared/src/engine`, 16 findings).** `createEngine` is a 280-line closure with about twenty mutable locals and three overlapping caches. An import cycle (belief, recommend, explain, evidence) led `explain.ts` to re-implement `expectedUtility`, `pABeatsB` and the utility formula; the per-sample utility and argmax loops exist three to four times. `recommend()` is 160 lines in a file with six concerns. The `Likelihood` type forces `undefined as unknown as` placeholders. Dead aliases and `DEFAULTS` fields, a hidden WeakMap side channel, 25 function-type aliases, about 160 finding-ID comments.

**API and harness (`api/src`, 20 findings).** `tools.ts` (1066 lines) holds nine tools in one closure. `runTurn` is a 300-line function with an unreadable reply-repair ladder. `session.ts` mixes types, a test double, the Postgres store, an LRU cache and the runtime getter. Layers import in both directions, with a real cycle through `application.ts`. Grounding uses a NaN-sentinel `Figure`. Conditional-spread noise everywhere although `exactOptionalPropertyTypes` is off. Five near-identical mutate handlers, env re-parsed per request, an engine stub copy-pasted into five test files.

**Data pipeline (`scripts/src` without `eval`, 17 findings).** `runLocalitiesStep` is 350 lines with an 18-parameter positional SQL statement. Rent-stat and land-price loading is pasted three times. `calibrate-transit.ts` copies the fallback detour formula from `fallback-topology.ts`, with three identical edge interfaces. `median`, the "file missing, here is how to create it" reader, the `--source-date` parser, the download-and-ZIP-check and the hand-rolled transaction each exist two to four times. About twenty scripts repeat the `DATABASE_URL` guard and main-check. Per-row INSERT loops where chunked `unnest` is the house style.

**Evaluation (`scripts/src/eval`, 16 findings).** `personas.ts` (1023 lines) holds six concerns. `simulate.ts` mixes the simulation core, datasets, baseline gate, report and CLI, and other scripts import all of it for one dataset loader. `engine-loader.ts` is a pass-through layer. Probes are typed as `Record<string, unknown>` and cast out. Stats, arg parsing, git sha and path helpers are duplicated between the two halves.

**Web (`web/app/agent`, 18 findings).** `useAgent.ts` (731 lines) is a god-hook, and the whole 40-field controller is passed to 13 components as `agent`. `GuideReply.tsx` (620 lines) is five components in one file; `Chat.tsx`, `QuestionTurn.tsx`, `ShortlistPane.tsx`, `ProfileForm.tsx` and `WorkingDrawer.tsx` carry nested ternaries and inline logic. Two toast systems. `ResultsMap` fakes a `NeighborhoodResult` with a double cast. `client.ts` re-implements `web/lib/api.ts`.

## How it is done

Five lanes, one Sonnet subagent each. Each lane works in its own worktree and branch, cut from `feat/high-severity-cleanup`, with its own local test database (`tokyo_cleanup_<lane>_test`), so lanes never break each other's builds or test runs.

1. **Engine** first, because API, eval and web import `@tokyo/shared`. Web starts at the same time: it is independent.
2. **API, data, eval** start once the engine lane has merged into `feat/high-severity-cleanup`.
3. Each lane is merged back as it finishes. Directories do not overlap, so merges are mechanical.

Order inside every lane: delete dead code and comment noise first (cheap, shrinks what follows), then shared helpers and type boundaries, then the big decompositions, then small readability fixes. Commit per logical step, with plain messages (`refactor(engine): ...`) and no attribution trailers.

### Scoping decisions

- **Behavior-changing remedies are out.** Web 18 (load the voice script on fewer routes) is reduced to extracting the constant. Web 9 keeps both error strings byte-identical. Any remedy that would change a log line, a CLI output or a stored value is dropped or reduced to its pure part.
- **Conditional spreads (API 6):** remove them only where the object is not spread over another object and no code checks `in` or `Object.keys` on it, since `{ x: undefined }` and `{}` differ there.
- **Per-row inserts to `unnest` (data 7):** done only where an integration test covers the table.
- **`simulate.ts`:** the main worktree has uncommitted edits to it by the medium-round agent. The eval lane checks first; if the file is still dirty there, it leaves `simulate.ts` and `simulate/*` untouched this round and does everything else.
- **Migrations 0020–0026:** stale comments are flagged only.

## Gate

Every lane, before it reports done, and once more after the final merge:

- `compare-tests.sh <worktree> tokyo_cleanup_<lane>_test <lane>`: no test fails that passed in the baseline (baseline: 910 pass, 18 known local-fixture failures, 28 skipped, 956 total). Every baseline test name that disappears must be an intentional rename (finding IDs removed) or move.
- `pnpm -r typecheck` and `pnpm lint` clean.
- No file over 1000 lines; no finding-ID comments left (`grep -rnE '\b(H|R|D|E|UX|P)[0-9]{1,2}\b'` on comments in the lane's paths).
- Engine: the golden and invariant tests pass unchanged; no expected value in any test is edited.

After all lanes merge, one final review pass with the same standard checks the whole branch for anything missed, and the result is merged into `feat/medium-severity-fixes`.
