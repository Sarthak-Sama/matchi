# Homes build log

Resume from here. The plan is `docs/plans/homes-build-plan.md`; the working rules are in `docs/plans/homes-orchestrator-prompt.md`.

**Not yet judged by a person.** No real person has rated a recommended home yet.

## Starting point (Dec 26, 2026, commit 6fbd9aa)

| Check | Result |
| --- | --- |
| `pnpm typecheck`, `pnpm lint` | Pass |
| `pnpm test` | 971 passed, 78 skipped (database suites, with `DATABASE_URL` unset). With a `_test` database set they run; only a handful still skip |
| `pnpm eval:sim --check-baseline` | Pass. Regret 2,214 yen at q=6, ECE 0.0314 |

No failures existed before this work, so any failure is new.

## Tasks

| Task | Status | Evidence |
| --- | --- | --- |
| 0.1 Baseline | Done | Table above |
| 0.2 Contracts | Done | `shared/src/contracts/{fees,facts,homes,hunt}.ts`, `shared/src/engine/contract/home.ts`; typecheck |
| 0.3 New preferences and evidence | Done | `eval:sim --synthetic` output is identical, digit for digit |
| 0.4 Schema | Done | 0053 applied on Postgres 17 locally, on the dev database and three empty ones. Postgres 16 is only proven when CI runs |
| 0.5 Flags, region, cache, script names | Done | `api/src/config.ts`, `api/vercel.json`, `package.json` |
| 1.1 Ranking, 1.2 Stay cost | Merged | Hand-worked homes agree within ¥0.02. The twelve strangers and three fresh sets of 24 pass every automatic check on sample homes, and the area simulation is unchanged. With 20,000 houses and 100,000 rooms an answer takes about 0.2 s and a page of the list 11 ms. **Below target:** with 12,000 houses the candidates held the true best home for 94 to 98% of sampled people (target 99%), though missing it cost only ¥1 to ¥60 a month (limit ¥100); the invented crowd pays 59 to 81% of a generous budget (target 85 to 97%). 1.7 measures and tunes both. **Unproven:** any real home |
| 1.3, 1.4, 1.7 | Running, each in its own worktree | `api/src/homes/service.ts` is the agreed line between 1.3 and 1.4 |
| 1.10, 1.13, 1.15 | Running, each in its own worktree | 1.13 in two halves: Oakhouse, COURI, goodroom; and Able, Housecom, R-Store; merge one by one after review |
| 1.8 Where to look, and the person's door | Merged (4ad3b61), not yet reachable in the app | Typecheck, lint and the existing 1,034 tests pass. **Still to do:** 1.4 registers its routes (`briefWithWards` then `doorsFor`; `addHomes`), swaps the pass-through `checkRooms` in `member-homes.ts` for the reader's, and passes the Composer `onReadPage`; 1.6 places the `Doors` panel; 1.13 adds the four closed sites to `SITES`. **Unproven:** the four start addresses were never opened; share house or flat is guessed from the layout |
| 1.5 Sample homes, 1.16 test requests | Merged | 1,000 invented houses and 5,227 rooms seeded in the local `tokyo` database, from sources marked `sample`. The answer checker caught all five kinds of planted mistake against a stand-in ranking. `check:private` passes. Reseeded after 1.2. **Still to do:** the worker must skip `kind = 'sample'`. **Unproven:** the three phrasings against the chat model (1.4). Three of the twelve (two offices, high-end pair, knows the area) have no sure fit among the sample homes, so they only test the near-miss answer |
| 1.9 Opening and saving pages | Merged with fixes, no real site opened yet | On a local stand-in: two crawls and a re-read stored only real changes, pages came 3 s apart, refusals paused the site, expiry deleted. 21 sources registered in the local database, all switched off. After merge I ran the ward planner on the real station data. **Still to do:** a site needs `kindOf(url)` before its sitemap can be crawled (1.13); switching a source on is a hand step in the local database; cards must cope with an empty name or operator. **Unproven:** the `hunt` command, until ranking and sites merge |
| 1.6 Home cards, list and pane | Merged, with 1.8's panel placed in it | 24 browser tests pass (normal and reduced motion) against an invented API; screenshots looked at. **Unproven:** everything against the real routes (1.4). **1.4 must match:** `GET /homes/list?sort&only&from` with `only` as comma-separated facts plus `confirmed_today`; `DELETE` evidence keeps `homes` in its view; `POST /homes/added` returns `{view, leftOut, ranks}`; `alsoAt[].stayYen` is per month. **Left for later:** Copy and Share still describe areas; the phone sheet is titled "Your shortlist"; the map shows at most 200 homes; style photo questions are Wave 3 |
| 1.12 General listing reader | Merged | On 18,953 rooms of invented pages, 18,946 were read right and no wrong row passed the checks. It drops rows it cannot prove, and whole pages that list more open rooms than they say are free. `member-homes.ts` now uses its `checkRooms`. **Unproven:** any real page. The 95% target waits for the first site readers and your three saved pages |
| 1.14 Pictures a model reads | Merged. The gateway works; **reading floor plans is off** | On 20 plans drawn by hand, answers fixed first: the chat model got 16, 16 and 17 right and called 2, 1 and 1 walk-through rooms private. `google/gemma-4-31b-it` got 13, 12 and 11 right, called none private wrongly and left the rest unknown. Until one is good enough, the odds of 2.10 step 4 and the question to the person decide. **Spent ¥15.11** of the ¥500. **Unproven:** any real plan, because both sites' picture hosts answer 403. Callers must pass `{ db }` |
| Terms of eight sites | Done | `docs/source-terms.md`. Oakhouse, COURI, Able, Housecom, goodroom: no ban found. R-Store: rights reserved, as the plan said. **Tokyo Sharehouse and CHINTAI are held**: their terms cover any unpermitted use, not only copying |
| 1.11 | Waiting | On the tasks above |

## Where the build differs from the plan

| Where | What | Why |
| --- | --- | --- |
| 2.4, kernels | Home weights are read against their own usual size. "Looks matter a lot" aims at 4 times the usual value of looks, as it already did for areas | With the area scale, saying looks are essential would have aimed at 8% of the budget and *lowered* the 12% starting point |
| 2.4, kernels | "Saving" is turned into yen at a saving of a tenth of the budget | It is a rate, not an amount, so the existing kernels had no effect on it |
| 2.4, routes | Browsers send `ClientEvidenceSchema`, which has no home or style items | The direct evidence route used the full schema and would have accepted invented home numbers |
| 2.3, 0053 | Adds `listing_sources.gone_tau_days` and `rooms.reported_gone_at` | Section 3.3 needs a per-source rate, and 2.8 needs to remember a "gone" report |
| 3.1, saving | The cap of 1.5 is a truncation, so "as cheap as possible" averages about 1.0, not 1.2 | A pile of people at exactly 1.5 would break the density used when the belief moves |
| 2.6 | Tokyo Sharehouse and CHINTAI readers are built from the plan's notes but open nothing yet | The plan told the owner these sites forbid copying. They forbid any use without permission, so the owner's yes rested on a weaker reading |
| 2.6, photos | A photo host whose own robots.txt answers 403 is not opened | Seen on `img.able.co.jp`, the Oakhouse and Tokyo Sharehouse S3 hosts and `livingpass-image.goodrooms.jp`. Those may not be the listing photo hosts |
| 2.8, doors | The panel does not yet say "a screenshot works too" or "your filters are set" | Neither is true until 2.7 and 1.13 |
| 2.8, wards | A named place overrides the commute limit; with no limit given, 30 minutes by train is used | A named place is where they want to live. The long commute still shows in the minutes |
| 1.9, fixed at merge | "Avoid" wishes no longer drop a home before it is opened; a flat's rent is compared with the whole budget, not one person's share; sample and real homes are never loaded or tied together; one `briefFromProfile` | The first two would have hidden good homes silently |
| 2.6 | One advert's address is stored once, so re-reading a stored site's page counts once towards its daily limit | The limit still holds for the live sites, which open an address once a day |
| 1.13 | No reader for Tokyo Sharehouse or CHINTAI until the owner answers | Both are closed, and a reader written without seeing a page would be a guess. Each is one small file, added when the answer is yes |
| 3.2, a flat's bills | An unstated utility bill is expected to cost about ¥10,000 a month in a flat, but does not count against the budget | The person pays the utility companies, not the landlord. Leaving it out made flats look cheaper than share houses that include it |
| Tooling | `eval:sim` runs its seeds in up to four processes | 41 s became 17 s with the same digits |

## Needed from you

0. **Pictures: yes or no.** The picture servers of Able and Housecom answer "403" when asked for their rules file. Oakhouse and goodroom each have one that does the same, and task 1.13 is finding out whether it holds their listing photos. I treat that as a refusal, so their photos and floor plans are not opened and those homes can't be judged on looks. The web's own standard (RFC 9309) reads that answer as "there are no rules here", and storage servers often give it for a file that doesn't exist. A yes would open pictures there, one a second, and still stop if a picture itself is refused.
0. **Yes or no for Tokyo Sharehouse and CHINTAI**, now that you know the wording (`docs/source-terms.md`, "Two things to decide").
1. **Nine more briefs** from people unlike you. Put each in its own file in `data/private/briefs/`.
2. **Three saved pages** (SUUMO, HOME'S, GaijinPot): open your real search, save as "Web page, HTML only" into `data/private/pages/`, and paste the three addresses into `data/private/pages/addresses.txt`.
3. **Your school**: confirm it in the first brief, which marks it as a guess.
