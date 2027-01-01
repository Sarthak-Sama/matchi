# From neighbourhood to front door: listing search for Matchi Agent

Dec 21, 2026 · Proposal, not yet agreed. Revised the same day: accounts, stored chats and a paid tier added; the infrastructure gaps are now closed rather than designed around.

## Summary

Matchi Agent recommends Tokyo neighbourhoods. This plan extends it to real homes: share-house rooms first, then apartments. It finds them on operator sites and portals, ranks them by what the person actually values (including how a house looks), checks they are still available and helps the person act before someone else does. Home search is a **paid feature** for signed-in members. Neighbourhood search stays free.

**The core decision:** a home is a finer-grained area, and interior taste is one more preference valued in yen. The engine already learns what a person values, picks the question that would most change the recommendation, and refuses figures no tool returned. Homes go through that same engine. They do not get a separate filter-based search bolted on.

An example of what the agent should be able to say:

> A room just opened in a 代田 (Daita) house that matches the lounges you picked. It's ¥6k a month more than your cheapest match, but over your 8-month stay it costs less because there's no key money. Checked 20 minutes ago. Want me to draft the inquiry?

Each figure in that reply comes from a tool result: the price difference, the stay cost and the check time. The taste claim cites the photos it rests on.

## How sure we are about each part

| Kind                              | Meaning                                               | Examples                                                                                                                                                                                         |
| --------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Verified in this codebase**     | Checked in the code on Dec 21, 2026                   | Particle belief with 4,000 samples, source-specific evidence noise, the 25 s model timeout, simulated-user and persona evals, sessions deleted after 7 days                                      |
| **Evidence from other companies** | Published by the company itself; mostly self-reported | Separating aesthetic from technical photo quality (idealo), condition scores by room with a confidence value (Restb.ai), weak labels from listing text (Zillow), bait-listing detection (LIFULL) |
| **Hypothesis to test**            | Reasoning, not yet measured                           | That a vision model given your example photos beats embedding similarity; how fast good rooms are taken; how quickly an agent can write a new site scraper                                       |
| **Legal question**                | Needs a qualified opinion before launch               | Whether sending inquiries for members counts as brokerage; terms of each source for commercial use                                                                                               |

A hypothesis ships only with a baseline and a measurement (see [Evaluation](#evaluation)).

## What the codebase already provides

| Capability                                                                                                                        | Where                                                         | How this plan uses it                                                        |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Particle belief over preference parameters valued in yen (4,000 samples), importance weights, effective sample size, rejuvenation | `shared/src/engine/belief.ts`, `rejuvenate.ts`, `defaults.ts` | Homes are scored per particle, exactly like areas                            |
| Next question chosen by expected value of information; a stop rule                                                                | `questions.ts`, `ask-or-stop.ts`                              | Decides when a taste question or a stay-length question is worth asking      |
| Evidence sources with their own noise: `tap` 0.02, `text` 0.1, `implicit` 0.3                                                     | `shared/src/engine/contract/evidence.ts`                      | Photo picks are `tap`; enlarging a photo or dwelling on a card is `implicit` |
| Evidence removal replays the belief                                                                                               | `tool-engine.ts` (`remove_evidence`)                          | Deleting something from "What Matchi remembers" replays the belief           |
| `amenity_tradeoff`, `relax`, `why_not`                                                                                            | prompt and `tool-engine.ts`                                   | "Would you pay ¥8k more for this look?" and near misses on homes             |
| Grounding check on every figure, area name and superlative                                                                        | `api/src/agent/grounding.ts`, `figures.ts`                    | Extended to listing facts and photo citations                                |
| `recommend` re-runs automatically after a state-changing tool                                                                     | `api/src/agent/tool-phase.ts`                                 | New home evidence counts as state-changing                                   |
| Commute, last-train and crowding facts per locality                                                                               | `anchor-times.ts`, `route-facts.ts`, `transit-facts.ts`       | Any home geocoded to a `locality_id` inherits them                           |
| Area rent model                                                                                                                   | `shared/src/domain/rent.ts`, `rent_market`                    | Expected rent, used for the bait-risk score                                  |
| Chat text kept out of the model's read-only database role                                                                         | `agent_sessions` in `public` (migration 0019)                 | Stored conversations keep this separation                                    |
| Per-turn cost in yen and daily usage limits                                                                                       | `turn.ts` (`turnCostYen`), `public.agent_usage`               | Becomes the per-account cost ledger and quotas                               |
| Simulated users with hidden preferences                                                                                           | `scripts/src/eval/simulate/`                                  | Extended with hidden taste and real homes                                    |
| Nightly persona conversations scored by a calibrated judge                                                                        | `scripts/src/eval/personas*`, `.github/workflows/nightly.yml` | Adds home-search personas                                                    |
| Consented session outcomes                                                                                                        | `db/migrations/0038_session_outcomes.sql`                     | Extended with homes saved, inquired about and rejected                       |

## Infrastructure this plan adds

The first draft worked around five gaps. This version builds the missing pieces. Two of the earlier constraints were never compromises, and they stay as design decisions.

| Gap                                                                        | What we build                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sessions are anonymous and deleted after 7 days                            | **Accounts and stored conversations** ([Accounts](#accounts-and-stored-conversations))                                                                                                                                                                     |
| The model client is text-only                                              | **A model gateway** with image input, batch jobs for ingestion, per-task model settings and a cost ledger per account and per house                                                                                                                        |
| No background worker                                                       | **An always-on worker** from the start, with a Postgres-backed job queue and scheduler. It runs a headless browser for script-heavy sites. GitHub Actions is no longer used for ingestion.                                                                 |
| No vector index                                                            | **pgvector** on Neon, which supports it (pgvector 0.8.1 on Postgres 18 per Neon's October 2025 changelog; confirm the current version). Local and CI use a small image that adds pgvector to `postgis/postgis:16-3.4`. Embeddings are stored as `halfvec`. |
| Ranking memory grows with candidates (4,000 samples × candidates, Float32) | **City-wide candidate generation** replaces the earlier "top 15 areas" gate ([Ranking](#ranking)). Full ranking runs on ~500 candidates, about 8 MB per active session.                                                                                    |

**Kept on purpose:**

- **Vision scoring runs in the background, not in a turn.** Scoring 40 houses' photos takes far longer than a turn should, on any infrastructure. Streaming scores into the cards as they arrive is also the better experience. A single uploaded inspiration photo is the exception: it is embedded during the turn.
- **Full particle ranking runs on candidates, not the whole inventory.** Generating candidates and then ranking them is the standard design for large inventories (Airbnb's search uses embedding retrieval before ranking). It is not a workaround.

## Accounts and stored conversations

**Who gets what:**

| Tier      | Identity                                                      | Features                                                                                        |
| --------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Anonymous | Current anonymous session, deleted after 7 days of inactivity | Neighbourhood search                                                                            |
| Signed in | Account                                                       | Neighbourhood search; conversations kept until deleted, across devices; "What Matchi remembers" |
| Paid      | Account with an active subscription                           | Home search, taste learning, watched houses, room alerts, inquiry drafting                      |

**Design:**

- **Sign-in:** passkeys and email magic links. Users live in Matchi's own Postgres, so conversations, watches and billing join with plain SQL, matching the codebase's no-ORM approach.
- **Claiming a session.** Signing in attaches the current anonymous session to the account, so nothing typed before sign-in is lost.
- **Conversations.** `agent_sessions` gains an owner and a title, and owned sessions are exempt from the 7-day deletion. The engine is still rebuilt from the stored seed and state, as today. Chat text stays unreadable by the model's database role.
- **What Matchi remembers.** A page listing the lasting facts and preferences (anchors, budget, stay length, evidence items, taste examples, taste memo). A new conversation starts from it by replaying that evidence into a fresh engine. Deleting an item removes it and replays the belief, using the existing `removeEvidence` path.
- **Entitlements are checked on the server.** Tools are offered by mode **and** entitlement, so a free member's model is never offered home tools. Routes check entitlements too.
- **Notifications:** email first, then web push. LINE is an option for Japan.
- **Data rights:** export and delete, with account deletion cascading to conversations, memories, watches and uploads. Uploaded inspiration photos go to private storage and are never shown to anyone else.

## Paid tier

- **Billing:** a subscription through a payment provider that supports JPY. Its webhooks update an `entitlements` table.
- **Cost ledger.** Each account records turn tokens (`turnCostYen` exists), stage-2 taste scoring, on-demand crawls and alerts. Understanding a house is cached and shared by every member, so each member's own cost is mostly their turns and taste scoring. Re-score only when the taste memo or examples change meaningfully.
- **Quotas** per account, replacing per-IP daily limits for signed-in members.
- **Pricing** is an open decision. Set it from the cost ledger after Phase 1.

### Legal checks before charging

These are questions for a lawyer, not conclusions.

- **Real Estate Brokerage Act (宅地建物取引業法).** Acting as agent or intermediary (代理・媒介) for a lease, as a business, requires a 宅建業 license. MLIT says whether a service needs one is judged on what it actually does, case by case. Providing information is generally treated differently from working toward a contract between the parties. Until there is a legal opinion:
  - Matchi provides information and drafts messages.
  - The member sends inquiries from their own email.
  - Matchi does not negotiate terms, and takes no fees from landlords or agencies.

  MLIT's grey-zone resolution system (グレーゾーン解消制度) can give a formal answer for a specific business model. Get the opinion before Phase 3b and before launching the paid tier.

- **Act on Specified Commercial Transactions (特定商取引法).** A paid online service needs the required seller disclosure page.
- **Act on the Protection of Personal Information (APPI).** Privacy policy, purposes of use, deletion, and rules for sending personal data to model providers outside Japan.
- **Source terms for commercial use.** A paid product changes the terms question for every source. Commercial use needs explicit permission or a feed; see [Sources](#sources).

## Architecture

```
 web (Next.js, Vercel) ──► api (Fastify, Vercel functions): auth, entitlements, agent turns
                                   │
          ┌────────────────────────┼─────────────────────────────┐
          ▼                        ▼                             ▼
 Postgres (Neon)           model gateway                 worker (always on)
 PostGIS + pgvector        text + image, batch,          job queue + scheduler
 accounts, chats,          per-task models,              headless browser
 homes, jobs               cost ledger                   email + push sender
                                                         private upload storage
```

No model browses websites during a turn. It would be too slow for the turn budget (`MAX_TOOL_CALLS_PER_TURN = 6`), too fragile, and its results could not be verified.

```
┌─ COLLECT (worker) ─────────────────────────────────────────────────────┐
│ source adapter → normalize → geocode → locality_id → dedupe            │
│ snapshot every crawl → days listed, price changes, relistings          │
└────────────────────────────────────────────────────────────────────────┘
┌─ UNDERSTAND (worker, cached per house) ────────────────────────────────┐
│ always:    text labels, photo room type, embeddings, photo quality,    │
│            condition                                                   │
│ on demand: vision-model taste scoring for houses on a shortlist        │
└────────────────────────────────────────────────────────────────────────┘
┌─ DECIDE (api, inside the turn) ────────────────────────────────────────┐
│ SQL filters → city-wide candidates → 4,000-sample ranking → chance of  │
│ best fit and next question → grounded reply with source, check time    │
│ and photo citations                                                    │
└────────────────────────────────────────────────────────────────────────┘
┌─ ACT (worker) ─────────────────────────────────────────────────────────┐
│ watch rooms in saved houses → alert with a drafted inquiry → member    │
│ sends → (3b, after legal review) reply reading fills unknown fees      │
└────────────────────────────────────────────────────────────────────────┘
```

**Worker requirements:**

- A Postgres-backed queue with `SKIP LOCKED`, retries with backoff, dedupe keys and cron. graphile-worker and pg-boss are the two candidates; confirm cron support when choosing.
- LISTEN/NOTIFY needs a direct, unpooled connection, which is already the project default.
- Check how a permanently connected worker affects Neon compute billing.
- No Redis, matching the existing rule.

### Houses and rooms, not flat listings

In a share house, taste belongs to the **house** (lounge, kitchen, atmosphere). Price, size and availability belong to each **room**, and they change much more often.

- A house is understood once, and that work is shared by every member.
- Rooms are refreshed often, which costs almost nothing.
- Matchi can rank houses for a member **before** a room is free, then alert them when one opens.

An apartment is a house with one unit.

## Data model

| Table                           | Contents                                                                                                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accounts`, auth tables         | identity, sign-in methods, notification preferences                                                                                                                                                     |
| `agent_sessions` (extended)     | owner, title; owned sessions are exempt from the 7-day deletion                                                                                                                                         |
| `memories`                      | lasting profile facts and evidence per account, each with source conversation and date; replayed into new conversations                                                                                 |
| `taste_profiles`                | liked and rejected example photos, uploaded photo references, taste memo, version                                                                                                                       |
| `entitlements`, `subscriptions` | plan, status, period, payment provider ids                                                                                                                                                              |
| `usage_ledger`                  | per account: turns, tokens, yen, taste scoring, crawls, alerts                                                                                                                                          |
| `listing_sources`               | adapter id, terms status and date checked, commercial-use permission, rate limit, enabled flag                                                                                                          |
| `houses`                        | `locality_id`, point, nearest station, walk minutes, type, year built, renovation year, house rules (gender policy, 外国人可 "foreigners welcome"), shared facilities, room-type embeddings (`halfvec`) |
| `rooms`                         | house id, type (private / shared / dorm, or apartment layout), floor area, floor, rent, available from, minimum stay, status                                                                            |
| `room_costs`                    | common fee, deposit, key money, guarantor, agency, renewal, cleaning, contract type. Each value is known, stated as zero or unknown, with its source (listing, flyer, operator reply) and date.         |
| `room_snapshots`                | each crawl's price and status per room; these feed days on market, price cuts and relistings                                                                                                            |
| `house_photos`                  | hash, source URL, room type, `photo_quality`, `condition`, confidence, embedding                                                                                                                        |
| `house_taste_scores`            | vision-model score per house × taste-profile version: score, cited photo ids, one-line reason                                                                                                           |
| `availability_checks`           | each check: method, result, time                                                                                                                                                                        |
| `watches`, `notifications`      | account, house, created, last alerted; each notification sent and whether it was opened                                                                                                                 |

Listing photos are stored as hashes, URLs and derived data. The images are not re-hosted.

## Ranking

All terms are in yen per month, computed per particle θ:

```
U(home | θ) =  area terms of its locality, except rent          ← existing engine
            −  stay_cost(room, D)                               ← (upfront fees + monthly × D) / D
            +  θ.walk      × walk minutes from this building
            +  θ.taste     × taste_match(house)                 ← §Taste
            +  θ.condition × condition(house)
            +  θ.common    × shared-space quality               ← share houses only
```

**City-wide candidate generation**, instead of choosing areas first:

1. **SQL filters:** firm budget, move-in date, home type, house rules, open or watchable.
2. **Cheap scoring** of every remaining home under the mean belief **and under about 20 sampled particles**, with taste similarity computed by pgvector. Keep the union of the top homes under each, about 500.
   - The mean alone would drop homes that are best only for some plausible versions of the member's preferences. The sampled particles keep them.
3. **Full ranking** of the union with all 4,000 particles: chance of best fit, regret, next question, why-not and relax.

Areas become the explanation, not a gate: "your best homes right now are in 代田 (Daita) and 池ノ上 (Ikenoue), next to 北沢 (Kitazawa)". A member can still say "only 北沢", which becomes a hard filter.

**Other ranking rules:**

- **Stay length D** is a new profile fact. The question picker asks for it when the answer would reorder the shortlist, which is likely when share houses and key-money apartments are both on it.
- **Uncertainty.** Unknown fees and thin or poor photos widen each term's spread instead of moving its centre. The agent says what it can't see: "the listing shows no kitchen".
- **Bait risk is a gate.** A home with high bait risk is held back until a live availability check passes. A "below expected rent" note appears only on homes that passed a check within the last few hours.
- **Varied shortlists.** No more than two homes from one operator or one building on a shortlist.

## Taste

Taste has two parts, each handled by the method that suits it.

**A. What the member likes: learned from their own examples, not a fixed rubric.**

- **Cold start: a style grid.** Cluster every lounge photo embedding into about 12 groups and show one representative photo per group. Two or three taps give the model real examples. Members can also describe a style in words ("modern, cool, not dated"), which is a weaker signal, or upload an interior photo they love, which is embedded during the turn.
- **Stage 1, recall (milliseconds, pgvector).** Similarity between each home's room-type embeddings and the member's liked and rejected examples. Rejected examples count as much as liked ones.
- **Stage 2, precision (worker, cached per taste version).** For the top ~40 houses, a vision model sees the lounge, kitchen and room photos next to the member's examples. It returns a score, the photo ids behind it and a one-line reason, which stream into the cards. _Hypothesis:_ this beats stage 1 alone. Ship it only if it does.
- **Taste memo.** From the picks, a model writes short likes and dislikes ("warm wood, matte surfaces, indirect light / glossy white, ceiling tube lights"). It is shown as editable chips; each edit becomes `tap` evidence. The memo is stored in `taste_profiles` and carries across conversations.
- **Implicit signals.** Enlarging a photo or dwelling on a card becomes `implicit` evidence, which the engine already weights as the noisiest source.

**B. How much taste is worth: the belief engine.** `θ.taste` is valued in yen like every other preference. "Would you pay ¥8k more for a house like the ones you picked?" uses the existing `amenity_tradeoff` evidence.

**Which taste question to ask.** Show lounge photos from **two shortlisted houses whose order would swap depending on the answer**. If taste can't change the top pick, don't ask.

**General scores, kept deliberately few:**

- `photo_quality` is a confounder. Ranking corrects for it so a good camera can't buy rank (idealo separates aesthetic quality from technical quality).
- `condition` covers wear and upkeep. Restb.ai scores condition separately from quality, by room, with a confidence value.

**Labels for those two scores.** Japanese listing text gives labels for free: リノベーション済 (renovated), 改装 (refurbished), 新築 (newly built), デザイナーズ (designer property), photo captions. A vision model labels the rest. About 300 photos are reviewed by hand, the same size as Zillow's validation set. A small classifier on the embeddings then replaces most vision-model calls.

## Trust

- **Grounding.** Listing facts enter tool results with `source`, `checked_at` and ids, and `collectNumbers` accepts them. Claims about appearance must cite photo ids. "Unknown" fees are allowed and must be stated.
- **Freshness.** The worker re-checks a home's detail page before it enters a top 3 (for example, looking for 募集終了, "listing closed"). The card shows the time of the last check.
- **Bait listings (おとり物件).** These are ads for rooms that are taken or never existed. In a 2024 survey of 1,100 renters, 67.6% said they had met one; LIFULL reports 87% accuracy for its AI detection of ended listings. Signals for the risk score:
  - rent well below the model's expected rent
  - the same unit posted by several agencies
  - a long time on the market
  - reused photos
  - no exact address or floor

  Operators that list their own rooms carry lower risk, which is why Phase 0 starts with one.

- **Fair housing.** Never infer or rank by what residents are like (nationality, age, gender) from photos or text. Stated house rules are listing facts and can be filtered on. Zillow's AI mode runs a fair-housing classifier on both questions and answers.

## Harness changes

| Change                                                                                                                 | Where                                                                    |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Authenticated routes; conversation ownership; claiming an anonymous session                                            | `api/src/routes/agent*`, `session-store-pg.ts`                           |
| Tools offered by `mode` (`areas` / `homes`) and by entitlement                                                         | `session.ts`, `tools.ts`                                                 |
| A new conversation starts from the member's memories                                                                   | `session-store-pg.ts`, new `api/src/agent/memories.ts`                   |
| `search_homes`, `get_home`, `compare_homes`, `why_not_home`, `taste_probe`, `save_house`, `draft_inquiry`              | new `api/src/agent/tool-homes*.ts`                                       |
| Evidence `pick_photo {chosen, rejected}`, `prefer_home {a, b}`, `reject_home {id, reason?}`, `stay_length`             | `shared/src/engine/contract/evidence.ts`, `evidence-kernels.ts`          |
| Home candidates feed a utility matrix with home columns, so `recommend`, `whyNot`, `relax` and questions work on homes | `shared/src/engine/utility.ts`, `recommend.ts`, `explain.ts`, `relax.ts` |
| Candidate generation (SQL filters, mean belief plus sampled particles, pgvector)                                       | new `api/src/agent/home-candidates.ts`                                   |
| `search_homes` and the new evidence types count as state-changing                                                      | `tools.ts` (`MUTATING_TOOLS`)                                            |
| Listing facts and photo citations accepted by grounding                                                                | `grounding.ts`, `figures.ts`                                             |
| A `homes` stream event, so cards fill in as checks and taste scores arrive                                             | `@tokyo/shared` contracts                                                |
| Prompt rules for homes: quote the check time, separate monthly from upfront costs, never describe residents            | `prompt.ts`                                                              |
| Model gateway with image input, batch jobs and the cost ledger; agent turns keep their current behaviour               | new `api/src/models/`                                                    |
| Worker: adapters, understanding pipeline, checks, taste scoring, alerts                                                | new `worker/` package in the pnpm workspace                              |

**Closing the loop.** `draft_inquiry` writes a polite message in Japanese or English that asks about **every field still unknown** (fees, availability, viewing dates), plus a viewing checklist of what the photos don't show. In Phase 3a the member sends it from their own email. Automated sending and reply reading (Phase 3b) wait for the legal opinion.

## Sources

| Order    | Source type                                       | Condition                                                                                  |
| -------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Phase 0  | One share-house operator that lists its own rooms | Terms and robots.txt read; commercial-use permission requested before the paid launch      |
| Phase 2  | Operator feeds and partnerships                   | A free feed in exchange for inquiries. This is the preferred route for a paid product.     |
| Phase 2+ | More operators, aggregators, GaijinPot, portals   | Only with permission for commercial use. **SUUMO stays off** unless permission is granted. |

Respect robots.txt, rate-limit every source and record each source's terms and permission status in `listing_sources`.

**Scrapers.** One adapter per source, written by an offline coding agent from saved sample pages, with fixture tests. CI runs them nightly, and the agent proposes repairs for review when a site changes. A general extractor that validates its output against the schema covers sources without an adapter yet. _Hypothesis:_ this makes adding a source fast. Measure the real time.

## Evaluation

| Area                        | Method                                                                                                                                                                       | Baseline                                                               |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Extraction                  | Field-level accuracy on 50 hand-checked rooms per source; money fields reported separately                                                                                   | —                                                                      |
| Candidate generation        | Offline: run full ranking on the whole inventory and check how often its best home was among the candidates                                                                  | Mean belief only                                                       |
| Freshness                   | Share of top-3 homes still available when a member opens them                                                                                                                | —                                                                      |
| Taste                       | Agreement with your held-out pair choices after N picks                                                                                                                      | Text-only start, then stage 1 alone; stage 2 must beat stage 1 to ship |
| Condition and photo quality | Agreement with the ~300 hand labels                                                                                                                                          | —                                                                      |
| Whole agent                 | `scripts/src/eval/simulate`: simulated users get a hidden taste (a held-out style cluster) and a hidden stay length; measure regret in yen and questions until the best home | The current area-only flow                                             |
| Conversation                | Home-search personas in the nightly persona job and its calibrated judge                                                                                                     | Current persona baseline                                               |
| Bait risk                   | Precision of high-risk flags against live checks                                                                                                                             | —                                                                      |
| Alerts                      | Time from a room appearing at the source to the alert being sent; time from a room appearing to it closing, from `room_snapshots`                                            | Measure turnover first; it decides how often to check                  |
| Cost                        | Yen per active paid member per month, from the ledger                                                                                                                        | Sets pricing                                                           |

**The number to track from day one:** does the top 3 include a home the member would actually inquire about?

Set numeric pass thresholds after the first baseline run, not before.

## Phases

| Phase                          | Builds                                                                                                                                                                                                                                                                     | Done when                                                                                                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F · Foundations**            | Accounts and sign-in; owned, stored conversations; claiming anonymous sessions; "What Matchi remembers"; entitlement checks (no billing yet); worker with queue and scheduler; model gateway with cost ledger; pgvector on Neon, local and CI                              | A signed-in conversation survives 30 days and another device; a scheduled job runs on the worker; an image request is recorded in the ledger; CI passes with pgvector |
| **0 · Real homes, one source** | One operator adapter on the worker; houses, rooms, costs and snapshots; geocoding to `locality_id`; stay cost; city-wide candidate generation and full ranking; availability check before the top 3; homes mode; style grid and stage-1 taste; grounding for listing facts | Money fields are correct on 50 hand-checked rooms; the top 3 for your own search are available when opened; candidate recall is measured                              |
| **1 · Taste**                  | Photo room types; `photo_quality` and `condition` from text labels and review; stage-2 vision scoring with photo citations; taste memo across conversations; `taste_probe` chosen by value of information; implicit evidence; simulated users with hidden taste            | Stage 2 beats stage 1 on your held-out pairs and in simulation, or it is dropped; cost per member is known                                                            |
| **2 · Coverage and trust**     | More sources through agent-written adapters; operator feeds; cross-site dedupe; bait-risk score; flyer (マイソク) and floor-plan reading for shortlisted homes; near misses through `relax`                                                                                | No bait listing in your top 5 over two weeks of real use; time to add a source is measured                                                                            |
| **3a · Watch and alert**       | `save_house`; room alerts by email and web push with a drafted inquiry the member sends; viewing checklist                                                                                                                                                                 | You view a home from an alert; alert latency is measured                                                                                                              |
| **3b · Sending and replies**   | Sending with approval; reply reading into `room_costs`; viewing times. **Only after the legal opinion.**                                                                                                                                                                   | The legal opinion is recorded and the flow matches it                                                                                                                 |
| **4 · Paid launch**            | Billing and entitlements; quotas; seller disclosure page; privacy policy; commercial permission from every enabled source                                                                                                                                                  | All legal checks are recorded; pricing is set from measured cost                                                                                                      |

## Not building

- A model browsing sites during a turn.
- A general "beauty" score. Taste is personal; only `photo_quality` and `condition` are general.
- Recommendations from similar members, until there are enough consented outcomes.
- A "good deal" note on a home without a recent availability check.
- Anything that infers what residents are like.
- Negotiating with agencies, or charging them per contract, unless the legal opinion allows it.

## Open decisions

1. **Auth approach.** Requirements: passkeys and magic links, users in Matchi's own Postgres, works with Fastify and Next.js. Compare two or three libraries against these.
2. **Worker host and queue library.** Requirements are listed under [Architecture](#architecture).
3. **The Phase 0 operator.** Pick one after reading its terms and robots.txt.
4. **The vision and embedding models.** Choose by a short bake-off on the ~300 labels.
5. **Notification channels** after email: web push, LINE or both.
6. **Pricing,** from the cost ledger after Phase 1.
7. **Legal counsel** for the brokerage question, before Phase 3b and the paid launch.

## References

- Zillow: [attribute recognition in listings](https://www.zillow.com/tech/attribute-recognition-in-real-estate-listings), [Home Insights](https://www.zillow.com/tech/helping-shoppers-find-a-home-using-home-insights), [AI mode and fair-housing classifier](https://www.zillow.com/news/zillow-debuts-ai-mode)
- Airbnb: [categorizing listing photos](https://medium.com/airbnb-engineering/categorizing-listing-photos-at-airbnb-f9483f3ab7e3), [WIDeText](https://medium.com/airbnb-engineering/widetext-a-multimodal-deep-learning-framework-31ce2565880c), [Categories with human in the loop](https://medium.com/airbnb-engineering/building-airbnb-categories-with-ml-human-in-the-loop-35b78a837725), [listing embeddings](https://medium.com/airbnb-engineering/listing-embeddings-for-similar-listing-recommendations-and-real-time-personalization-in-search-601172f7603e), [embedding-based retrieval](https://arxiv.org/html/2601.06873v1)
- Restb.ai: [property condition](https://restb.ai/solutions/property-condition/)
- idealo: [ranking hotel images](https://medium.com/idealo-tech-blog/using-deep-learning-to-automatically-rank-millions-of-hotel-images-c7e2d2e5cae2)
- Stitch Fix: [latent style](https://multithreaded.stitchfix.com/blog/2018/06/28/latent-style/), [Style Shuffle](https://newsroom.stitchfix.com/blog/10-billion-interactions-and-counting-on-style-shuffle-the-data-powering-your-personalized-shopping-experience/)
- LIFULL: [bait-listing detection](https://www.watch.impress.co.jp/docs/news/1551775.html), [renter survey on bait listings](https://www.excite.co.jp/news/article/Prtimes_2024-08-26-33058-554/), [floor-plan recognition poster](https://www.nii.ac.jp/dsc/idr/userforum/poster/IDR-UF2024_LIFULL.pdf)
- OpenAI: [shopping research](https://openai.com/index/chatgpt-shopping-research)
- Neon: [pgvector](https://neon.com/docs/extensions/pgvector), [October 2025 changelog](https://neon.com/docs/changelog/2025-10-10)
- Brokerage law: [MLIT reference](https://www.mlit.go.jp/sogoseisaku/point/content/001765675.pdf), [mc-law commentary on brokerage and platforms](https://www.mc-law.jp/kigyohomu/16373)
- Most company figures above are the companies' own claims.
