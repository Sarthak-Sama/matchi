# Matchi home search: build plan

Dec 26, 2026 · Final. The owner set two conditions for signing it off, and both are in: show every home that fits instead of three (D22), and work for anyone's request instead of only theirs (D23). Direction: `docs/plans/listing-search-plan.md`. Built by: `docs/plans/homes-orchestrator-prompt.md`.

**The bar.** The top 3 contains a home this person would actually inquire about, whoever this person is. When two designs are otherwise equal, the one that serves that bar wins.

**How to read claims here.** _Read_ means checked in this repository. _Measured_ means I ran a throwaway prototype on an Apple M5; the ranking prototypes used synthetic homes, so they show that the maths works, not how good it is on real homes. _Real_ means measured on real listings or photos on Dec 25 or 26, 2026 (section 11). _Simulated_ means real flats judged by invented people. _Sourced_ carries a link. _Guess_ means exactly that, with the cheapest test beside it.

**What this product is.** Good rooms are scarce and go quickly. In 43 Oakhouse houses I sampled, 84% of rooms were full (_real_). So Matchi is a **hunter that keeps looking for you**, not a search box you use once. The order of work follows from that: find every room, catch it as it opens, and only then polish the ranking.

---

## The plan in one page

**The problem.** The best share houses sit on Tokyo Sharehouse, and the best flats on SUUMO and GaijinPot. Some of those sites refuse automated readers. On the one I could check, about one "free" room in four wasn't free.

**The idea.** A portal is a mirror: an owner or an agent put every home on it, often on several sites at once. So Matchi looks everywhere, then checks the good ones at their source, or finds the same flat on a site it may read. One request goes out through five doors, and each site is used only in the way it allows.

| Door | Sites | Who opens the page | What Matchi keeps |
| --- | --- | --- | --- |
| **1 · Owners' sites** | Oakhouse, COURI, BeGood and others | Matchi, on a schedule | Facts, refreshed |
| **2 · Live look** | Big open sites. Flats: Able, Housecom, goodroom, CHINTAI, R-Store. Share houses: Tokyo Sharehouse | Matchi, when someone searches | Facts and a link, for 24 hours |
| **3 · Your browser** | Sites that refuse robots: SUUMO, HOME'S, GaijinPot, UR | You, with one click on a link that has your filters set. A small browser extension reads the page you are looking at, and its photos when you click the icon. Nothing to copy or paste | Facts, private to you |
| **4 · Your inbox** | The same sites, through their own new-listing emails | The site writes to your private Matchi address | Facts, private to you |
| **5 · An agent** | The agents' own database (REINS), closed to the public | You send a ready-made Japanese message | What the agent sends back |

**What you see.** Three picks with full reasons, then every other home that fits, ranked, twenty at a time, all on the map.

**Built for anyone.** Every request becomes the same few parts: who is moving, money, where, how long, what kind of home, and wishes drawn from about 60 facts that adverts state. No code is written for one brief. Twelve invented people test every change, and a fresh random set tests every wave (6.2).

Homes are priced for the person's real length of stay, with each person's commute. Opening and reading pages costs ¥0 through every door. Only the paid model costs money: about ¥1 for a chat turn, and about ¥0.1 for each picture it has to read. Judging a photo's style is free.

**Shown to work on real pages, Dec 25 and 26, 2026** (section 11)

- **Twelve very different requests, one method.** A student, a couple with two offices, a family of four, someone with a cat, an older person who needs a lift, a pianist and six more. In 24 pages, Able gave up every flat it has within each person's budget: from 12 for three friends to 316 for the cat.
- **Three homes are too few.** Renters ask about 4.9 homes before they sign ([RSC survey, 2026](https://www.rsc-web.jp/webkanri/kanri/wp-content/uploads/2026/10/3215fb7f54713696ae0099656ea32852.pdf)). Take the five a person would ask about. The first three on our list include at least one of them 35–57% of the time, and the first twenty do 86–93% (_simulated_). Two quick reactions lift the first three to 55–78%.
- **Photos beat building age.** On 63 flats I judged by eye, photos told modern from dated 96% of the time and building age 92%. Age also can't see a renovation: 3 of 23 flats in buildings from before 2000 looked modern, and it put them near the bottom. So photos decide, on every site. Where Matchi may not open the page, the extension judged the photos on the screen just as well (96%), downloading nothing. I tried that on a page I built from the same photos.
- **"Cool" can be taught.** Words couldn't tell a flat with character from a plain new one (59%). Eight marked flats of each kind could: 78% on flats the score had never seen, for free. That is 32 flats and my own marks, so the owner's ten minutes of marking decide.
- **No more pasting.** A test extension read a results page as it opened. All 35 homes arrived, ranked, in 0.14 seconds, and the ranks appeared on the site's own page.
- **Share houses.** For two people with two destinations, 90 pages of Tokyo Sharehouse held 340 houses, and 28 had two private rooms within budget. The owners' own pages then settled which were real.
- **Two rooms on paper can be one in practice.** In all but one of the 42 newer "2K" flats whose floor plan I looked at, you reach one bedroom through the other. No advert I read said so in words. Matchi will.
- **The same flat costs different amounts.** At least 7 of 15 free flats on R-Store were also on CHINTAI that day, two of them ¥6,000 and ¥10,000 a month cheaper. Matchi shows the best advert for each home.
- **A portal is right about three times in four.** Owners confirmed 54 of the 73 rooms it showed as free. Their pages also added opening dates, a higher price for short stays, and that two rooms were for women only.
- **One general reader is enough for most sites.** With no site-specific code it got 49 of 53 rooms right on operators it had never seen, and simple arithmetic checks rejected 8 of the 9 wrong rows.
- **Advertised rent misleads.** One flat "from ¥157,000" costs ¥322,000 a month on a 12-month lease.

**Not shown yet:** that the extension works on SUUMO and GaijinPot themselves, which I could not open; that people will install it; that your idea of _cool_ can be taught as well as mine was; what SUUMO's alert emails contain; how often a flat an agent advertises is really still free; and that a real person would inquire about a top-3 home.

**How it is built.** Nine waves. Wave 1 ends with real homes, twelve invented people served, and the owner's verdict on ten briefs. Nothing is public until the owner has used it for a real search.

---

## 1. Decisions

### The ones that shape everything

| # | Decision | Reason | Rejected | What would change my mind |
| --- | --- | --- | --- | --- |
| D1 | **A home is a column in the existing belief engine**, with its own cost, commute and walk replacing its area's | `recommend`, `whyNot`, questions and evidence kernels already work on "a utility matrix with columns" | A separate scorer for homes | Home simulation shows worse regret than filters plus price sort |
| D2 | **Evidence stores the home's numbers, not a pointer to the home** | A listing can vanish and the session still replays identically. Section 3.2 | Keeping dead listings forever and joining at replay | Nothing foreseeable |
| D3 | **No pgvector.** Vectors are plain `bytea`/`real[]`; matching runs in process | An exact scan of 20,000 houses × 768 numbers takes 10 ms in Node (_measured_), and ranking needs only 12 numbers per house. It removes an extension that Homebrew does not build for our Postgres 17 and that CI's image lacks | pgvector with HNSW | Over about 500,000 houses, or searching individual photos across the city |
| D4 | **Taste is a small Bayesian model: stated words set it, taps refine it**, sampled per particle | It knows how unsure it is, fits in 0.7 ms (_measured_), and lets the existing value-of-information logic choose photo questions | A vision model that writes and scores a free-text memo | It fails its gate (section 6.2) |
| D5 | **The taste memo is a view of that model**, using a fixed vocabulary of style words | What the person reads is exactly what ranks. It removes the memo-writing model, text-to-image search and a separate `taste_profiles` table | A model-written memo stored beside the ranking | People keep typing styles the vocabulary lacks (we log them) |
| D6 | **The house is the unit of ranking**, shown with its best room. The headline is "chance it is within ¥X of your best option" | "Chance it is the best" collapsed from 14% to 1.6% when I added ten near-identical rooms. "Within 3% of budget" stayed at 29% (_measured_) | Ranking rooms | — |
| D7 | **Room inventory lives in each API instance as typed arrays**, refreshed by a small delta query every turn | 100,000 rooms score in 0.5 ms per sampled preference; loading them takes about 110 ms locally; a 300-row delta takes 1 ms (_measured_) | Scoring in SQL; a search service | Over about 1 million rooms |
| D8 | **Late results arrive by polling**, only while something is pending | A held-open function bills memory the whole time ([Vercel](https://vercel.com/docs/functions/usage-and-pricing)); a poll costs almost nothing | Server-sent events held open; WebSockets | Most looks finish after the page has closed |
| D9 | **Read owners' and agents' public listing pages directly where we found no ban on reuse**, show facts with a link to the original, and never collect from sites that prohibit it | Owner's decision, Dec 25, 2026: Matchi refers people to the listing and does not sell it. That brings real homes forward to Wave 1. Section 2.6 | Waiting for written permission everywhere; scraping every site | An operator objects (switch it off the same day), or the lawyer advises against it |
| D10 | **One search, five doors.** Each site is used only in the way it allows: read and kept, looked up live, opened by the person, emailed to the person, or asked for through an agent. Section 2.8 | The best homes the owner found by hand were on Tokyo Sharehouse and GaijinPot. One live look at the first turned up 28 houses that fitted a real request, and ten pages of CHINTAI turned up 130 flats. A results page the person opens in their own browser reads exactly like the page itself (_real_: 72 of 72 homes when pasted, 35 of 35 through a small extension), so even closed sites can join the ranking | Search-engine snippets, the last draft's answer: results were 194 to about 5,000 days old (_real_). Disguised browsers, rotating addresses, CAPTCHA solving and bought scrapes: one block or complaint would end the product | A site gives permission or a feed. It then moves to door 1 |
| D11 | **Spend nothing until people pay.** Ranking is our own maths, photo understanding runs on the owner's Mac, and everything else stays inside free tiers | Owner's request, Dec 25, 2026. Section 4, Spending by stage | Renting a worker, database and email plan from the start | The first paying member, or a free limit is reached |
| D12 | **Rank rooms that are about to open together with rooms that are free, and watch the full ones** | Of 808 rooms, 9% were free and 7% had a stated opening date, usually within two months (_real_). Counting both nearly doubles the choice. Alerts move from Wave 6 to Wave 2 and need no account | Ranking only what is free today | Opening dates turn out to be unreliable |
| D13 | **Many operators through one general reader.** Plain code finds the rooms on any listing page, arithmetic checks reject bad rows, and the coding agent writes a small fix only for a site that fails | 49 of 53 rooms right on operators it had never seen. After a few general fixes, 164 of 169 on Tokyo Sharehouse and 163 of 163 on CHINTAI. Able needed ten lines of its own (_real_). Reading costs nothing per page | A hand-written reader for every site. A model reading every page: a small local model invented homes that were not there (_real_) | Fewer than half of new operators pass without a fix, or upkeep passes two hours a week |
| D14 | **Words first, taps second** | On 47 real Oakhouse room photos I labelled blind, "modern, not dated" in words ordered pairs correctly 94% of the time. Repeated on 63 flats from two agents, the words scored 96%. Ten photo taps alone reached 73% (_real_, one rater) | Starting with a photo grid | The owner's 300 pairs say otherwise |
| D15 | **Real homes and the owner's ten briefs come in Wave 1**, as a gate | The old plan reached a real home in Wave 2 and a real person's verdict in Wave 3. That is too late to learn it is wrong | Synthetic homes first | — |
| D16 | **Any group can search together from Wave 1.** Friends get free rooms in one house, or one flat with a door each. A couple or a family shares | Four of the twelve test requests are for two people or more | Treating a group as several separate searches, which would never put them in the same home | — |
| D17 | **A home counts by who confirmed it, and when.** An owner's page, or a page you opened yourself today, can be a pick. So can a flat that a named agent advertises, if the advert was updated in the last seven days and opened today. A share house that only a portal mentions appears in the list, marked, but never as a pick | Owners confirmed 54 of 73 rooms that a portal showed as free, in 17 houses. At least two houses were wrong on every room. The owners' pages also added dates, the price for the stay, and a women-only rule the portal had left out (_real_). A flat is different: outside the trade, the agent's advert is the best evidence there is, so the card says exactly that and brings the question to ask | Showing portal results as available. Holding every flat back until someone phones | Reports show that fewer than half of advertised flats are still there |
| D18 | **Decide where first, then fetch.** From destinations, from named places, or from neither: then our neighbourhood engine suggests the areas | Station times cut the map before any page is opened. With two destinations, 96 of 492 stations suited both people. With one person and 30 minutes to Shibuya, 272 did, so the budget and the wishes have to do the rest (_real_) | Copying whole portals and filtering afterwards | — |
| D19 | **Price every home for the person's real stay** | One flat showed "from ¥157,000" and cost ¥322,000 a month, all in, on a 12-month lease. One operator's rooms cost ¥5,000 less a month for six months or longer, and only the portal said so (_real_) | Ranking on advertised rent | — |
| D20 | **People who want their own room need their own door.** Then a flat fits only if each bedroom can be entered without crossing another. The floor plan decides | Of 42 newer 2K flats within budget, 41 failed and one was unclear. Of 16 newer 2DK, 2LDK and 3K flats, 12 passed (_real_, one rater: me) | Counting bedrooms, as every listing does | People tell us they don't mind |
| D21 | **Find every advert for the same home, and show the best terms** | At least 7 of 15 R-Store flats were also on CHINTAI, two of them cheaper. Of 21 flats advertised more than once on CHINTAI, 5 had different terms: one was ¥10,000 a month cheaper, another asked ¥147,000 less key money (_real_). It also turns a flat pasted from a closed site into one Matchi can check | Merging duplicates and keeping whichever came first | Fewer than one flat in ten has a second advert |
| D22 | **Show every home that fits, ranked. The first three get the full reasons** | Before signing, renters asked about 4.9 homes on average, and 60% asked about four or more ([RSC 2026](https://www.rsc-web.jp/webkanri/kanri/wp-content/uploads/2026/10/3215fb7f54713696ae0099656ea32852.pdf), 62 renters). Our first three include one of a person's own five favourites 35–57% of the time, the first twenty 86–93% (_simulated_) | Three homes only. A long list in no useful order | People never look past the first three |
| D23 | **One request shape and one list of facts for everybody.** The owner's own request is one test among many | The last draft could fully express four of twelve invented requests. It had no way to say "separate bath", "second floor or higher", "with a lift" or "near Shimokitazawa, I work from home" | A new field each time somebody wants something new | More than one stated wish in ten matches no fact |
| D24 | **The starting assumptions must make an invented crowd rent like real people** | The last draft counted a yen saved as a yen gained, so its crowd paid 66% of their budget. Real renters under 30 paid 99–106% of what they had planned ([at home 2023](https://athome-inc.jp/wp-content/themes/news/pdf/under30-202311/under30-202311.pdf), 2,013 people). For almost everyone, it would have put the cheapest, oldest flats on top. Measured again on real homes on Dec 27, 2026: the first shipped numbers still had the crowd pay 72%, now 82%. Section 3.1 | Tuning to one person's verdicts | A newer survey says otherwise |
| D25 | **Photos decide style. Building age fills in only where an advert has no photo of the inside** | Photos 96%, age 92%. For buildings from 2000 to 2012, age was close to a coin toss (62%) and photos got 86%. Of 87 flats, 68 had a labelled photo of the inside. On closed sites, photos read off the person's screen scored 96% too (_real_) | Judging most homes by their year, as the last draft did | The owner's marks disagree with the photo score |
| D26 | **A small browser extension replaces copy and paste** | Pasting is a chore. An extension can read the page a person has just opened, and show Matchi's rank there, beside the site's own photos (_real_, on a saved page) | A bookmark button: one more click on every page. An extension that opens pages by itself: that is a hidden scraper using the person's name | Fewer than one computer user in four installs it |
| D27 | **Card photos come straight from the listing's site. Matchi never keeps a copy.** On the owner's own Mac from the start. For everyone else, the site's own preview picture once a lawyer agrees, and full photos with permission | On all nine sites I tried, pictures load inside another page. Five publish a preview picture for each home, the one you see when a link is shared (_real_). Copyright Act article 47-5 lets search services show small previews under conditions ([guidance](https://www.bunka.go.jp/seisaku/chosakuken/hokaisei/h30_hokaisei/pdf/r1406693_17.pdf)) | No photos until permission arrives. Copying photos to our server | The lawyer says no, or a site asks us to stop |
| D28 | **Some style words are shown, not described.** A word can be defined by marked photos instead of text. "Has character" is the first, and it is what "cool" means to Matchi | Words could not tell a flat with character from a plain new one (59%). Examples could: 73% after four of each kind, 78% after eight, 82% with all of them, on flats the score had not seen. With the marks shuffled, 49% (_real_, one rater: me) | A paid vision model rating every home: untested, and a cost on every search. It stays as the fallback | The owner's 60 marks give under 75% |

### Vendors and libraries

Versions seen on Dec 25, 2026. Pin exactly and recheck at install.

| Need | Choice | Why | Rejected | Would change if |
| --- | --- | --- | --- | --- |
| Queue | [graphile-worker 0.18.1](https://worker.graphile.org/docs/sql-add-job) | The API can enqueue in plain SQL inside its own transaction; cron, retries and job keys included. Needs Node ≥ 22.18 | [pg-boss](https://github.com/timgit/pg-boss): good, but enqueueing goes through its library | Queue tables slow the main database |
| Worker host | [Fly.io](https://docs.fly.io/about/pricing), Singapore, 2 GB | About $17/month (_estimate_), next to the database | [Railway](https://railway.com/pricing): Singapore too, dearer at 2 GB | Neon opens a Tokyo region |
| Database | Stay on Neon in Singapore, scale-to-zero off | Production is already `ap-southeast-1` (_read_). [No Tokyo region](https://neon.com/docs/introduction/regions). A queue worker keeps it awake: [$19/month at 0.25 CU](https://neon.com/pricing) | Moving provider | — |
| Accounts | [Better Auth ≥ 1.7.32](https://github.com/better-auth/better-auth) with its passkey and magic-link plugins | Uses our `pg` pool and our own schema; has a Fastify guide | [SimpleWebAuthn](https://simplewebauthn.dev/) by hand: we would own sessions and tokens | Another serious advisory. It has had several, including [magic-link takeover](https://github.com/better-auth/better-auth/security/advisories), all fixed before this version |
| Photo embeddings | [SigLIP 2 base](https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX), Apache-2.0, run on the worker | Pinned weights never get retired under us, and members' uploads never leave our own servers for a model vendor. The 8-bit version is 95 MB and takes 91 ms a photo without a graphics chip (_measured_) | [gemini-embedding-2](https://ai.google.dev/gemini-api/docs/embeddings) stays as the challenger | It wins held-out pairs by 3 points or more (section 6.2) |
| Vision labels and comparison | The current ai& account and `deepseek-ai/deepseek-v4.1-flash-1017` | It [accepts images](https://docs.aiand.com/capabilities/vision/), we already hold the key, prompts are not stored by default and it is served from Japan ([retention](https://docs.aiand.com/organizations/zero-data-retention/)) | Adding [OpenAI](https://developers.openai.com/api/docs/pricing) on day one | It scores worse than `gpt-6-luna` or `claude-haiku-5-5` on the 300 hand labels |
| Chat | Unchanged | Persona baselines exist for it | — | — |
| Payments | [Stripe](https://stripe.com/en-jp/pricing): Checkout, Billing, Customer Portal | Hosted card update and cancel pages, and [test clocks](https://docs.stripe.com/billing/testing). 3.6% + 0.7% | [PAY.JP](https://pay.jp/plan): 3.3%, but we would build the cancel and card pages. [Paddle](https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle): its rules may exclude listing services | Volume makes 1 point matter |
| Email | [Resend](https://resend.com/pricing) | Tokyo sending, [idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys) and inbound mail in one. Received mail counts towards the same free 3,000 a month | [Postmark](https://postmarkapp.com/pricing): inbound needs a higher plan | — |
| Second alert channel | [Web push](https://github.com/web-push-libs/web-push/releases) (`web-push` 4.0.0) | Free. On iPhone it needs the site added to the Home Screen ([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)) | LINE for now: paid per message and needs account linking | Alert open rates are poor on iPhone |
| Upload storage | A 512 px copy in Postgres, at most 80 KB | Even 6,000 uploads are under 0.5 GB. Deleting the account deletes the row | Cloudflare R2: another vendor and another deletion path | Uploads pass about 5 GB |
| Address to point | MLIT 位置参照情報 (block-level address points), imported once | Free, offline and repeatable; its [terms](https://nlftp.mlit.go.jp/isj/agreement.html) ask for attribution | A live geocoding API | Match rate under 90% on real addresses |
| First operator | **Oakhouse** | Its sitemap lists 176 share houses and 1,113 ordinary apartments. Pages carry rent, fees, size, status and opening date in plain HTML (_real_). It says vacancies refresh every 15 minutes. Few robots.txt rules | Cross House first: its robots.txt closes some paths | A full reading of the terms finds a ban. I found only a privacy page, no site terms |
| First agent | **Able** | 17,138 flats in the 23 wards (_real_). Every filter except rent sits in its web address. Sorted cheapest first, one to six pages held everything within budget for each of twelve requests (_real_). It states the agency fee, the size of each room, the update date, and whether friends may share. robots.txt closes four paths, none of them listings, and its [site policy](https://www.able.co.jp/policy/) does not ban reading | CHINTAI first: six times bigger, but it reserves its rights, so it waits for a yes | Able objects, or its rent and size stop matching what people find |
| Second agent | **Housecom** | About 54,000 homes in Tokyo (_my estimate_: it counts 179,524 adverts, because each of its shops lists the same room again). Rent, size and about 70 conditions are in its address. States the next date it will confirm each vacancy. robots.txt closes nothing we need, and I found no ban on reading. Only 3 of 16 Able flats were also there, so it mostly adds new homes (_real_) | CHINTAI, which reserves its rights | It objects |
| Browser extension | Plain Manifest V3, bundled with [`esbuild` 0.28.2](https://esbuild.github.io/), MIT | Around 300 lines, so no framework. The owner loads it from a folder for ¥0. Works in Chrome, Edge, Brave and Arc | A framework such as WXT. Safari, which needs a paid Apple account | Others need it: then the Chrome Web Store |
| HTML parser | [`parse5` 8.1.1](https://www.npmjs.com/package/parse5), MIT, in Node only | Follows the HTML standard, so broken pages parse as a browser would. The browser uses its own `DOMParser` | cheerio: a query layer we do not need | — |
| A reader sites can recognise | [`web-bot-auth` 0.3.0](https://www.npmjs.com/package/web-bot-auth), Apache-2.0, Wave 5 | Signs each request, so a site can tell Matchi from a disguised scraper. [Cloudflare lists such readers](https://developers.cloudflare.com/bots/concepts/bot/verified-bots/) free of charge; the operator must be a business with a public page about its bot | Pretending to be a person's browser | The [standard](https://datatracker.ietf.org/doc/html/draft-ietf-webbotauth-httpsig-protocol) is still a draft and may change |

**Do not enrol in Cross House's agent programme as it stands.** It pays per tenant. A success fee is the feature most likely to look like brokerage, and it gives Matchi a reason to rank that operator higher. Ask for data use without commission.

### Changes from the direction document

| Direction said | This plan does | Why |
| --- | --- | --- |
| pgvector on Neon, local and CI | No vector extension | D3 |
| About 500 candidates from the mean plus 20 sampled beliefs | **200 candidates from the mean plus 64** | In my test the mean alone found the true best 93% of the time at 200. Adding 50 samples reached 99.5% (_measured_) |
| `θ.walk` as a new term | Dropped | `station_walk` exists; the home's own walk replaces the area's |
| Not mentioned | **Room size and own-bathroom terms added** | Without them the ranking favours the smallest, cheapest room |
| "Upfront fees" as one number | Split into **money you lose** and **cash you need on the day** | A deposit comes back. It strains the move-in budget but is not a cost |
| `stay_length` as evidence | A profile fact | It is a fact about the person, not a preference |
| A snapshot row for every crawl | A row only when something changes | Every crawl would write 146 million rows a year |
| `taste_profiles` table, `homes` stream event, `taste_probe` tool | None of the three | The evidence log, the existing `state` event and `next_question` already do these jobs |
| Vision scoring for the top ~40 houses | None. Free photo numbers judge style, and marked examples teach what words can't, such as "has character" | D25 and D28. It costs ¥0 a search |
| Three homes | Three picks, then every home that fits | D22 |
| Alerts after coverage and accounts | Alerts in Wave 2, without an account | Most rooms are full, so catching openings is the product |
| Starting assumptions set by hand | Set by hand, then **learned from consenting members' choices** | The repository already does this for areas (`fit-priors`); the first draft of this plan forgot it |
| Private storage for uploads | A private Postgres row | One less vendor |
| One pool, filled by the worker | Five doors into one ranking | The best homes are on sites that treat robots differently. Section 2.8 |

---

## 2. System design

### 2.1 Data flow

```
request ─► one shape for everyone: who, money, where, how long, what kind of home, wishes
        ─► where to look: destinations, named places, or areas our own engine suggests
        ─► one filtered address per site
   door 1  owners' sites     worker, on a schedule ─────┐
   door 2  open sites        API, when someone asks ────┤► one reader ► checks ► houses, rooms, facts
   door 3  your browser      extension reads the page ──┤     (door 2 rows expire in 24 hours;
   door 4  your inbox        alert email ───────────────┤      doors 3 to 5 stay private to you)
   door 5  an agent          link or flyer handed over ─┘
rank on the facts ─► open the ~24 homes that could still reach the first twenty:
                     fees, missing facts, photos of the inside ─► rank again
share house on a portal ─► same house on the owner's site? ─► owner's page decides ─► "Checked today"
flat ─► its other adverts ─► newest date, best terms ─► "Able advertises it, updated today"
each person needs a door? ─► floor plan ─► if one bedroom leads through another, left out and counted
photos: drop non-rooms ► style numbers ► word scores, once each, picture not kept
Postgres ─► api instance: typed-array inventory (full load once, delta every turn)
turn ─► search_homes ► filters ► free AND opening rooms ranked together ► 3 picks + the list + 1 question
full houses that would win ─► "Worth waiting for" ─► watch ─► room opens ► alert once
what was shown, chosen, refused ─► nightly fit ─► better starting assumptions for everyone
```

No model browses a website during a turn; plain code opens the pages. API instances stay stateless: the inventory is a cache, and everything lasting is in Postgres.

### 2.2 Modules

| Module | Owns | Interface |
| --- | --- | --- |
| `shared/src/engine/homes/` | All ranking and taste maths. Pure and deterministic | `engine.homes(inventory)` returns a `HomeSession` |
| `shared/src/homes/reader/` | Any listing page to rooms, and the checks. Runs in Node and in the browser | `read(page: PageTree, url)` returns `ReadResult` |
| `shared/src/contracts/facts.ts` | The one list of facts an advert can state and a person can ask for (2.4) | `FACTS`, `factsIn(words)` |
| `shared/src/homes/sites/` | One file per site: addresses for a request, its own code for each fact, where its full list is, and a small fix if the reader needs one. No network. Used by the API, the worker and the browser | `addresses(brief)`, `codes`, `fullList()`, `fix(page)` |
| `shared/src/homes/{wards,agent-message,same-home}.ts` | Where to look: from destinations, named places, or neither; the message for an agent; whether two listings are the same room | `wardsFor(brief, times, likedAreas)`, `agentMessage(brief)`, `sameHome(a, b)` |
| `extension/` | Reads the listing page a person has open, with the same reader, and shows Matchi's rank on it. After a click on its icon, it also reads the photos on the screen. **Opens nothing, clicks nothing, fetches nothing** | Messages `homes`, `photos` and `ranks` |
| `shared/src/server/open-page.ts` | The only code that opens someone else's site: permission, robots.txt, spacing, honest name, stop rules | `openPage(db, sourceId, url)` |
| `shared/src/server/live-look.ts` | Door 2, and checks someone is waiting for. Runs in the API while a person waits, and in the worker on a schedule | `liveLook(db, sourceId, urls)`, `lookCloser(db, roomId)`, `checkRoom(db, roomId)` |
| `shared/src/server/read-plan.ts` | A floor plan to bedrooms, sizes and doors | `readPlan(imageUrl, statedRooms)` |
| `shared/src/server/check-wishes.ts` | A wish no advert states, checked against photos, plan and facts | `checkWishes(homes, wishes)` |
| `shared/src/domain/stay-cost.ts` | Turning fees into money | `feeSummary(fees)`, `stayCost(summary, months)` |
| `shared/src/server/model-gateway.ts` | Image requests with a JSON schema, per-task model names, token and yen counts | `visionJson(task, images, prompt, schema)` |
| `api/src/homes/` | Inventory cache, commute per house, cards, updates, entitlements | `getInventory()`, `homesView(session)` |
| `api/src/agent/tool-homes.ts` | What the chat model may do with homes | Tool definitions |
| `worker/` | Everything slow or scheduled | Job names and payloads below |

`api` and `worker` never import each other. They meet in Postgres and in `@tokyo/shared` types.

### 2.3 Schema

Next free migration is **0053** (_read_, on every branch). All new tables go in `public`, schema-qualified, with `REVOKE ALL ... FROM PUBLIC` and from `matchi_agent_ro` as in `0019`. Nothing about homes or members is exposed to `query_areas`.

**`0053_homes_inventory.sql`**

```sql
CREATE TABLE public.listing_sources (
  source_id text PRIMARY KEY, name text NOT NULL, url text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('owner','agent','portal','sample')),       -- who is speaking
  door text NOT NULL DEFAULT 'never' CHECK (door IN ('stored','live','never')), -- how Matchi may open it
  permission text NOT NULL DEFAULT 'none' CHECK (permission IN
    ('none','no_ban_found','rights_reserved','says_yes','terms_allow','written','sample')),
  permission_ref text, terms_checked_at date, robots_checked_at timestamptz, owner_ok_at date,
  keep_hours int,                                           -- NULL: keep facts and refresh them
  still_free real NOT NULL DEFAULT 1,                       -- share of its "free" rooms the owner confirms
  photo_display text NOT NULL DEFAULT 'none'              -- 2.6, rule 4. Always loaded from the site
    CHECK (photo_display IN ('none','owner','preview','full')),
  min_gap_ms int NOT NULL DEFAULT 3000, next_request_at timestamptz NOT NULL DEFAULT now(),
  max_pages_a_day int NOT NULL DEFAULT 5000, paused_until timestamptz,
  check_max_age_minutes int NOT NULL DEFAULT 1440, enabled boolean NOT NULL DEFAULT false,
  CHECK (NOT enabled OR (permission <> 'none' AND door <> 'never')),
  CHECK (permission NOT IN ('no_ban_found','rights_reserved')
         OR (photo_display <> 'full' AND terms_checked_at IS NOT NULL)),
  CHECK (permission <> 'rights_reserved' OR (door <> 'stored' AND coalesce(keep_hours, 999) <= 24
         AND max_pages_a_day <= 200 AND (NOT enabled OR owner_ok_at IS NOT NULL))),
  CHECK ((kind = 'sample') = (permission = 'sample'))
);
CREATE TABLE public.houses (
  house_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id text NOT NULL REFERENCES public.listing_sources, source_key text NOT NULL,
  duplicate_of bigint REFERENCES public.houses, operator text NOT NULL,
  name_ja text NOT NULL, name_en text, url text NOT NULL,
  home_type text NOT NULL CHECK (home_type IN ('share_house','apartment','house')),
  address text, point geometry(Point,4326), point_precision text
    CHECK (point_precision IN ('block','town','station')),
  locality_id text REFERENCES public.localities,
  access jsonb NOT NULL DEFAULT '[]',          -- [{stationGroupId, walkMinutes, stated}]
  year_built int, year_renovated int, residents int, showers int,
  facilities text[] NOT NULL DEFAULT '{}',
  facts jsonb NOT NULL DEFAULT '{}',           -- {fact: true|false|number}; a missing key means "not stated"
  style real[], style_space text, style_photos int NOT NULL DEFAULT 0,
  word_scores real[],                          -- one per style word, in taste_spaces order
  condition real, condition_sd real, looks jsonb NOT NULL DEFAULT '[]',  -- [{word, photoIds}]
  source_updated_on date, expires_at timestamptz,   -- expires_at is set on door 2 rows
  updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (source_id, source_key)
);
CREATE TABLE public.rooms (
  room_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  house_id bigint NOT NULL REFERENCES public.houses ON DELETE CASCADE, source_key text NOT NULL,
  label text, room_type text NOT NULL CHECK (room_type IN ('private','shared','dorm','unit')),
  layout text, size_sqm real, floor int,
  own_bath boolean, own_toilet boolean, own_kitchen boolean, furnished boolean,
  rent_yen int, fees jsonb NOT NULL,           -- FeesSchema; every fee key is always present
  rent_terms jsonb NOT NULL DEFAULT '[]',      -- [{fromMonths, toMonths, rentYen, monthlyFeesYen}]
  monthly_known_yen int, sunk_known_yen int, cash_known_yen int, unknown_fees int NOT NULL,
  min_months int, max_months int, term_months int, available_from date,
  status text NOT NULL CHECK (status IN ('open','closed','unknown')),
  bedrooms jsonb NOT NULL DEFAULT '[]',        -- [{tatami, ownDoor}]; ownDoor is null until the plan is read
  facts jsonb NOT NULL DEFAULT '{}',           -- as on houses; the room's own value wins
  style real[], word_scores real[], condition real, condition_sd real,  -- flats: each one is photographed itself
  looks jsonb NOT NULL DEFAULT '[]', preview_url text, closer_at timestamptz,  -- when its own page was read
  advertiser text, advert_updated_on date,     -- the agent named on the advert, and its date
  twin_of bigint REFERENCES public.rooms,      -- another advert for the same room
  bait_risk real, first_seen_at timestamptz NOT NULL, last_seen_at timestamptz NOT NULL,
  checked_at timestamptz, check_result text CHECK (check_result IN ('open','closed','failed')),
  updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (house_id, source_key)
);
CREATE INDEX ON public.houses (updated_at);
CREATE INDEX ON public.rooms (updated_at);
CREATE TABLE public.room_changes (   -- one row per change, never per crawl
  room_id bigint NOT NULL REFERENCES public.rooms ON DELETE CASCADE, at timestamptz NOT NULL,
  status text NOT NULL, rent_yen int, PRIMARY KEY (room_id, at));
CREATE TABLE public.house_photos (
  photo_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  house_id bigint NOT NULL REFERENCES public.houses ON DELETE CASCADE,
  room_id bigint REFERENCES public.rooms ON DELETE CASCADE,   -- set for a flat's own photos
  url text NOT NULL, sha256 text, phash bigint, credit text,
  room_type text, quality real, condition real, confidence real, tags text[],
  embedding bytea, embedding_model text, style real[], style_space text, UNIQUE (house_id, url));
CREATE TABLE public.taste_spaces (
  space_id text PRIMARY KEY, embedding_model text NOT NULL, dims int NOT NULL,
  projection bytea NOT NULL, room_means jsonb NOT NULL, house_cov real[] NOT NULL,
  words jsonb NOT NULL,                        -- word -> its 768 numbers, for scoring photos
  grid jsonb NOT NULL,                         -- 12 representative photo ids per home type
  translate_from jsonb NOT NULL DEFAULT '{}',  -- older space -> matrix
  active boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX ON public.taste_spaces (active) WHERE active;
CREATE TABLE public.fee_priors (
  home_type text, fee text, p_zero real NOT NULL, median_yen int, median_rent_months real,
  sigma real NOT NULL, n int NOT NULL, PRIMARY KEY (home_type, fee));
CREATE TABLE public.member_homes (          -- a listing someone handed over; private to them
  member_home_id uuid PRIMARY KEY, session_id uuid NOT NULL
    REFERENCES public.agent_sessions ON DELETE CASCADE,
  via text NOT NULL CHECK (via IN ('extension','paste','tap','photo','mail','agent')),
  site text, source_url text, seen_at timestamptz NOT NULL, home jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.availability_checks (
  check_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id bigint NOT NULL REFERENCES public.rooms ON DELETE CASCADE,
  method text NOT NULL CHECK (method IN ('page','member','feed')),
  session_id uuid REFERENCES public.agent_sessions ON DELETE SET NULL,
  result text NOT NULL, at timestamptz NOT NULL DEFAULT now(), UNIQUE (room_id, session_id));
CREATE TABLE public.source_pages (          -- what was opened, so nothing is opened twice in a day
  source_id text NOT NULL REFERENCES public.listing_sources ON DELETE CASCADE, url text NOT NULL,
  read_at timestamptz NOT NULL, rooms_found int, rooms_free int, ok boolean NOT NULL,
  PRIMARY KEY (source_id, url));
CREATE TABLE public.source_candidates (     -- operators seen in results that Matchi cannot read yet
  name text PRIMARY KEY, site text, times_seen int NOT NULL DEFAULT 1,
  first_seen date NOT NULL DEFAULT current_date,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','reading_terms','added','refused')));
```

Later migrations, each owned by one task:

| Migration | Wave | Contents |
| --- | --- | --- |
| `0054_address_points.sql` | 2 | `address_points (key text primary key, point, precision, vintage)` |
| `0055_watches.sql` | 2 | `watches (watch_id, session_id, house_id, …)`, `notifications` with `UNIQUE (watch_id, kind, dedupe_key, channel)`, `push_subscriptions` |
| `0056_accounts.sql` | 4 | Better Auth's tables in a new `auth` schema; `agent_sessions.account_id` (cascade) and `title`; `watches.account_id`; `memories`; `entitlements`; `usage_ledger`; `taste_uploads`; `legal_clearances`; `mail_doors (token primary key, account_id, until)` |
| `0057_inquiries.sql` | 7 | `inquiries`, `inquiry_messages` |
| `0058_billing.sql` | 8 | `subscriptions`, `billing_events (event_id text primary key)` |

**Door 2 rows expire.** Every query skips a house whose `expires_at` has passed, and the existing nightly cleanup route deletes it. A watch or an answer already given keeps only its numbers (section 3.2) and the link.

**One room, several adverts.** Each advert is its own row, and `twin_of` ties them together. A building on two sites is tied the same way by `duplicate_of`, and its rooms count under one building. Ranking already takes a house's best room, so for a flat the cheapest current advert for this person's stay wins without new code. A share house is different: where its owner's page is known, the owner's row wins whatever a portal's price says. Two adverts for one room must never count as two rooms for two friends.

**Room status in practice.** A room marked free, or with a stated opening date, is `open` with `available_from` set. Some real pages carry dates over a year in the past (12 of 808 rooms); treat those as free but unconfirmed, and check them before they can be picks.

**What was shown is recorded.** `0053` also adds `home_shown jsonb` and `home_actions jsonb` to `public.session_outcomes`: which homes, in what order, and which were opened, saved, refused or asked about. It uses the consent and scrubbing that table already has. Without the full set shown, choices cannot be learned from later.

**Never stored:** resident profiles, nationality or gender slots, or any text about who lives in a house. Adapters drop those fields before writing. `facts` holds only keys from the vocabulary in 2.4, including house rules a person can meet, such as `women_only` or `min_age`. "Two people OK" (二人入居可) often means couples or family, so it sets `two_people_ok` and not `friends_may_share`; only 友人同士可 or ルームシェア可 does that.

**Never shown to the model:** free listing text. The grounding check accepts any digit found inside a tool result, including in `untrusted_text` (`collectNumbers` in `api/src/agent/grounding.ts`, _read_), so a description saying "5 min from Shibuya" would make that figure look verified. Tools return structured fields only. A home from a portal or a pasted page is named neutrally, such as "2LDK near Minowa", because its title is someone else's text.

### 2.4 Contracts, fixed in Wave 0

**Fees** (`shared/src/contracts/fees.ts`)

```ts
export const FEE_KEYS = ["common","utilities","deposit","key_money","agency","guarantor",
  "cleaning","contract","renewal"] as const;
// "unknown" is a state you can see, never a missing key and never 0.
export const FeeSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("known"), yen: z.number().int().positive(), from: FeeOriginSchema, at: IsoSchema }),
  z.object({ state: z.literal("zero"), from: FeeOriginSchema, at: IsoSchema }),
  z.object({ state: z.literal("unknown") }),
]);                                  // FeeOrigin: "listing" | "flyer" | "reply"
export const FeesSchema = z.record(z.enum(FEE_KEYS), FeeSchema); // all keys required
```

**Preferences** (`parameters.ts`)

```ts
export const HOME_FEATURE_KEYS =
  ["taste","condition","room_size","own_facilities","shared_space","wishes"] as const;
export const PARAM_KEYS = [...existing, ...HOME_FEATURE_KEYS, "saving", "discount"]; // appended last
export const WeightKeySchema = z.enum([...FEATURE_KEYS, ...HOME_FEATURE_KEYS, "saving"]);
```

`direction`, `magnitude`, `no_preference`, `compare_importance` and `amenity_tradeoff` accept a `WeightKey`. "Looks matter a lot to me" and "I'd rather save money" then work through the existing kernels with no new code.

**Facts** (`shared/src/contracts/facts.ts`). One list, used by the reader, the sites' filters, the ranking, the chat model and the drafted question. Adding a fact is one line. Each has the Japanese and English words adverts use for it, a plain label, and whether silence usually means no.

| Group | Keys |
| --- | --- |
| Bath and kitchen | `separate_bath_toilet` `washstand` `reheating_bath` `bathroom_dryer` `system_kitchen` `two_burners` `gas_stove` `induction` |
| Room | `aircon` `wood_floor` `floor_heating` `balcony` `south_facing` `corner` `top_floor` `loft` `closet` `walk_in_closet` `indoor_washer` `furnished` `appliances` `renovated` `designer` `free_internet` |
| Building | `lift` `auto_lock` `video_intercom` `cameras` `delivery_box` `smart_key` `bicycle_parking` `motorbike_parking` `car_parking` `barrier_free` `quake_resistant` `city_gas` |
| What is allowed (silence usually means no) | `pets_ok` `instruments_ok` `piano_ok` `office_ok` |
| Other stated conditions | `friends_may_share` `two_people_ok` `couples_ok` `children_ok` `foreigners_ok` `students_ok` `older_people_ok` `women_only` `min_age` `max_age` `japanese_needed` |
| Contract | `no_guarantor_person` `fixed_term` `monthly_ok` `online_viewing` `move_in_now` `free_rent` `card_payment` |
| Numbers | `size_sqm` `bedrooms` `floor` `built_year` `walk_minutes` |

**Profile** gains an optional block:

```ts
Wish  = { fact: FactKey; strength: "must"|"want"|"want_a_lot"|"avoid"; min?: number; max?: number }
home?: { types: ("share_house"|"apartment"|"house")[]; stayMonths?: number; moveInBudget?: Limit;
         moveInBy?: string; areas?: string[]; places?: { name: string; maxWalk: number }[];
         wishes?: Wish[]; openWishes?: string[] /* in the person's words; no fact covers them */;
         asCheapAsPossible?: boolean; maxDeposit?: Limit; maxKeyMoney?: Limit;
         party?: { people: 1|2|3|4|5|6; bedrooms?: number; ownDoors?: boolean;
                   moneyIs: "each"|"total"; maxGapDays: number } }
// Anchor gains person?: 1..6, so each commute belongs to someone. Default 1. No anchor at all is fine.
```

`ownDoors` comes from what the person says. Friends or flatmates means yes, a couple or a family means no, and "two of us" gets one question: "One bedroom or two?"

`budget` keeps its meaning: money per month. `SessionState` gains `mode: "areas" | "homes"`, default `"areas"`.

**Evidence** (new union members)

```ts
HomeVector = { v: 1, house: string, room: string | null, savedYen, overBudgetYen, onceYen, oddYen, hours,
               overCapHours: number, sat: number[] /* 14 area + 6 home values */ }
StyleRef   = { photo: string, z: number[], words: number[] }      // 12 numbers, plus scores for stated words
choose_home { chosen: HomeVector, over: HomeVector[1..5] }
reject_home { home: HomeVector, set: HomeVector[1..5],
              reason?: "cost"|"looks"|"too_far"|"too_small"|"condition"|"shared"|"area" }
pick_style  { space: string, chosen: StyleRef[1..4], rejected: StyleRef[1..12] }
style_word  { word: string, sign: 1 | -1, space: string }
```

The chat model and the browser only ever send ids. The API fills in the vectors from its own inventory. A client that sends vectors is rejected.

**The search and the reader** (`shared/src/contracts/hunt.ts`)

```ts
HuntBrief  = { anchors: { person: number; to: Destination; maxMinutes: number | null }[];
               places: { name: string; maxWalk: number }[]; party: Party; budgetYen: number | null /* a month, all together */;
               kinds: HomeKind[]; stayMonths: number | null; moveInBy: string | null;
               wishes: Wish[]; style: string[];
               wards: string[] /* five-digit city codes, filled by wardsFor */ }
interface Site { id: string; hosts: string[]; codes: Partial<Record<FactKey, string>>;  // its own filter for a fact
               addresses(b: HuntBrief): { url: string; covers: string }[];
               fullList?(): string[];                        // door 1: its sitemap or list pages
               fix?(page: PageTree, read: ReadResult): ReadResult }
PageTree   = { tag: string; cls: string; href: string | null; items: (PageTree | string)[] }
ReadRoom   = { label, layout, sizeSqm, tatami, rentYen, fees: Partial<Fees>, statedTotalYen,
               status: "open"|"soon"|"full"|null, availableFrom, stops: { station, walkMinutes }[],
               address, url, facts: Partial<Record<FactKey, boolean | number>>,
               bedroomsTatami: number[], planUrl, previewUrl, photos: { url: string; label: string }[],
               advertiser, updatedOn }  // every field but rentYen may be null
HouseCard  = { name, rentFromYen, rentToYen, stops, facts, url }   // a list that shows houses, not rooms
ReadResult = { rooms: ReadRoom[]; houses: HouseCard[]; statedFree: number | null;
               rejected: { why: string; text: string }[] }
```

**Engine**

```ts
interface Engine { /* existing */ setTasteSpace(s: TasteSpace | null): void;
                   homes(inv: HomeInventory): HomeSession; }
interface HomeSession {
  recommend(k?: number): HomeRecommendation;
  list(o: { sort: HomeSort; only: HomeFilter[]; from: number; count: number }): { rows: HomeRanked[]; total: number };
  whyNot(houseId: string): HomeWhyNot;  compare(a: string, b: string): HomeComparison;
  relax(): HomeRelaxOption[];           vector(houseId: string): HomeVector;
}
interface HomeRecommendation {
  shortlist: HomeRanked[]; total: number; waiting: HomeWaiting[];
  silent: Partial<Record<FactKey, number>>;       // left out because the advert doesn't mention a must
  openCount: number; excluded: Record<HomeExclusion, number>; riskYen: number;
  shouldStop: boolean; nextQuestion: HomeQuestion | null; taste: TasteView;
}
interface HomeRanked { houseId; roomId; rank: number; pNear: number; nearYen: number; regretYen: number;
  gate: null | "bait" | "unchecked" | "portal_only" | "reported_gone";   // why it can't be a pick yet
  wishes: { fact: FactKey; met: boolean | null }[]; similar: number;      // others like it in the building
  stay: StayCost; breakdown: HomeBreakdown;
  alsoAt: { roomId: string; by: string; stayYen: number }[];   // the same room, other adverts
  strongest: Reason; compromise: Reason | null; unknown: FeeKey[] }
type HomeQuestion =
  | { kind: "home_fact"; missing: "budget"|"where"|"home_type"|"bedrooms"|"stay_months" }
  | { kind: "narrow"; fact: FactKey; left: number; evoiYen: number }     // when hundreds fit
  | { kind: "style_grid"; photoIds: string[] }
  | { kind: "style_pair"; a: PhotoOf; b: PhotoOf; evoiYen: number }
  | { kind: "home_pair"; a: string; b: string; evoiYen: number }
  | { kind: "time_tradeoff"; yen: number; minutes: number; evoiYen: number }
  | { kind: "clarify_conflict"; itemId: string; conflictsWith: string };
```

**Stream.** `AgentStateView` gains `mode` and `homes: HomesView | null`. The existing `state` event carries both, so the web event allowlist does not change. `HomesView` is the recommendation, a `HomeCard` per house, the count of pending checks, a `cursor`, and `sample: boolean`.

**Routes** (all under `/v1`)

| Route | Request → response |
| --- | --- |
| `POST /agent/session/:id/homes/evidence` | `{kind:"choose"\|"reject"\|"style"\|"word", ids…, reason?}` → `{view}` |
| `GET /agent/session/:id/homes/list?sort=&only=&from=` | Everything that fits, 20 a page → `{rows, total, silent, next}`. No model call. Registered before `:houseId`, like `doors` |
| `GET /agent/session/:id/homes/updates?cursor=` | → `{cursor, pending, cards: HomeCardPatch[], orderChanged}` or 204 |
| `POST /agent/session/:id/homes/rerank` | → `{view}`; no model call |
| `GET /agent/session/:id/homes/:houseId` | → `HomeDetail` |
| `GET /agent/session/:id/homes/doors` | → `{looked: [{site, rooms, free, at, unread}], open: [{site, url, covers}], agentMessage}` |
| `POST /agent/session/:id/homes/look` | Opens what this search still needs: live looks, then a closer look at the likeliest homes, then stale checks, for at most 60 s a call. Results arrive through `updates` → `{opened, left, stopped}` |
| `POST /agent/session/:id/homes/added` | `{via, sourceUrl, seenAt, rooms}`, at most 200 rooms, already read in the browser and checked again here → `{view, leftOut, ranks}`. The extension shows `ranks` on the site's page |
| `POST /agent/session/:id/homes/added/photos` | `{homeId, crops}` from the extension, at most 12 crops of 224 px and 30 KB each → 202. The scores arrive through `updates` |
| `POST /agent/session/:id/homes/added/read` | A screenshot → fields to confirm |
| `POST /agent/session/:id/homes/:houseId/report` | `{what: "there"\|"gone"\|"price"}` → `{view}` |
| `POST /taste/uploads`, `GET`/`DELETE /taste/uploads/:id` | A 512 px image, at most 80 KB → `{uploadId, state}` |
| `ALL /auth/*` | Better Auth |
| `GET /me`, `DELETE /me`, `GET /me/export` | Account, entitlements, export, delete |
| `GET /me/sessions`, `POST /agent/session/:id/claim` | Conversation list; attach an anonymous one |
| `GET /me/memories`, `DELETE /me/memories/:id` | What Matchi remembers |
| `PUT`/`DELETE /agent/session/:id/homes/watches/:houseId`, `POST /agent/session/:id/push` | Watch a house; push subscription. No account needed |
| `GET /me/watches` | Every watched house, once signed in |
| `POST /me/inquiries`, `POST /me/inquiries/:id/approve` | Draft; approve and send (flagged) |
| `POST /billing/checkout`, `/billing/portal`, `/billing/webhook` | Stripe (flagged) |
| `POST /inbound/email` | Resend webhook (flagged) |

**Tools in homes mode**

| Tool | Input | Changes state |
| --- | --- | --- |
| `search_homes` | `{}` | Yes: switches mode. Returns the three picks, how many homes fit, how many adverts are silent on a must, and what was and wasn't compared (2.8). The harness re-runs it after any change, as it does `recommend` |
| `list_homes` | `{sort?, only?, from?, count ≤ 10}` | No. For "show me more" or "only the ones with a balcony". The page shows the full list without the model |
| `get_home`, `compare_homes`, `why_not_home` | Ids | No |
| `observe_home` | `{items: [{choose, over} \| {reject, reason} \| {style_word, sign}]}` by id | Yes |
| `watch_home` (Wave 2), `draft_inquiry` (Wave 6) | `{house_id}` | Writes outside the session |
| Existing `lookup`, `set_profile`, `observe`, `remove_evidence`, `relax` | `set_profile` gains `home`, with its wishes. Anything no fact covers goes into `openWishes` in the person's words, never dropped | As now |

`toolsFor({mode, entitlements})` builds the list per turn. Without the `homes` entitlement the model is never offered a home tool, and it is told only that home search belongs to a paid plan.

**Jobs.** Each payload is `{v: 1, …}`, and each job reads current rows before acting.

| Job | Key, for deduplication | Retries |
| --- | --- | --- |
| `crawl_source {sourceId}` | `crawl:<source>` | 5 |
| `fetch_house {sourceId, sourceKey}` | `house:<source>:<key>` | 5 |
| `understand_house {houseId}` | `understand:<house>:<photo hash>` | 5 |
| `check_room {roomId}` | `check:<room>` | 2 |
| `look_closer {roomId}`: photo numbers | `closer:<room>` | 2 |
| `look_at_screen {memberHomeId, crops}`. The crops live only in this job's row, which goes when the job ends; the nightly cleanup removes failed ones | `screen:<home>:<hash>` | 2 |
| `check_wishes {sessionId, roomIds}` | `wishes:<session>:<hash>` | 2 |
| `live_look {watchId}`, once a day while the watch needs a door 2 site | `look:<watch>:<day>` | 2 |
| `read_alert_mail {mailId}` | `mail:<id>` | 5 |
| `read_health {sourceId}` | `health:<source>:<day>` | 2 |
| `embed_upload {uploadId}` | `upload:<id>` | 3 |
| `room_opened {roomId, openedAt}` | `opened:<room>:<time>` | 8 |
| `send_notification {notificationId}` | `notify:<id>` | 8 |
| `send_inquiry {inquiryId}` | `inquiry:<id>` | 3 |

**Rate limit per source.** Before every request, `UPDATE public.listing_sources SET next_request_at = greatest(now(), next_request_at) + min_gap_ms * interval '1 ms' ... RETURNING next_request_at` reserves a slot. It holds across jobs, processes and restarts. Rows are also re-read, so setting `enabled = false` stops a source within one request. A 403, a 429 or a human check sets `paused_until` a day ahead and is logged. Matchi does not try another way in.

### 2.5 How a late result reaches an open page (problem 8)

1. `search_homes` ranks what is already stored. It never waits.
2. Once the answer is on screen, the page calls `look`. In the background the API opens the door 2 pages this search needs, takes a closer look at the homes that could still reach the first twenty (2.8, step 6), then re-checks up to 8 stale ones, saving each result as it lands. If it is cut off, the next call carries on, because `source_pages` records what was opened.
3. The page polls `updates` after 2, 3, 5, then every 8 seconds while anything is pending, up to 6 minutes, only while the tab is visible. The API answers by comparing `updated_at` with the cursor.
4. Facts on a card (checked time, closed) update in place. **The order never moves by itself.** If the ranking would change, the page shows "3 new homes. Update list" or "Order changed. Update list", which calls `rerank`.
5. If a shown home has closed, its card says so at once and the next-best home is offered.

Sites are read side by side, so adding one adds no waiting. Able answers a request in one to six pages, so flats appear within seconds.

The longest look, Tokyo Sharehouse, is about 90 pages, or four and a half minutes at one page every 3 seconds. So `look` works in calls of at most 60 seconds. The page repeats the call while anything is left and shows progress: "Reading Tokyo Sharehouse, 34 of 90 pages. 5 homes fit so far." Closing the page stops it, unless a watch is set.

Waiting costs memory, not processor time. That look uses about 0.16 GB-hours at 2 GB. [Vercel's free plan](https://vercel.com/docs/functions/usage-and-pricing) includes 360 a month, enough for about 2,300 full looks. A site may refuse a data centre's address and accept one from a home. If that happens, its looks run only on the Mac. The photo model runs in the worker, not in the API, because it is too big for a function: photo scores arrive as late results too.

Nothing writes to `agent_sessions` from the worker, because `save` replaces the whole row and a second writer would make a live turn fail (`session-store-pg.ts:259`, _read_).

### 2.6 Sources

Checked Dec 25 and 26, 2026. "None found" means on the pages opened. Recheck each before enabling it. This is not legal advice.

**Owners' own sites. Door 1: read on a schedule and kept**

| Source | What it has (_real_) | robots.txt and terms | When |
| --- | --- | --- | --- |
| [Oakhouse](https://www.oakhouse.jp/robots.txt) | 176 share houses and 1,113 ordinary apartments, with every fee, opening dates, and whether foreigners and couples are accepted. Of 24 apartment pages read, 15 were in Tokyo, so perhaps 700 are (_rough_) | A few path rules. No site terms found; all rights reserved | **Wave 1** |
| [COURI](https://couri-s.com/) | 20 design-led houses with dated room tables | Open except the WordPress admin. Only a privacy policy is linked | **Wave 1** |
| [BeGood](https://bgj.co.jp/robots.txt) | Room tables with rent, fee, size and opening date. 9 of the 28 houses in the live look are on it | Open except the WordPress admin. Only a privacy policy is linked | **Wave 2, first** |
| [Social Apartment](https://www.social-apartment.com/robots.txt) | 32 private rooms on one page; every fee on the room page | No rules. None found; all rights reserved | **Wave 2** |
| [Come on UP](https://www.comeonup-house.com/) | 33 houses; some rents sit behind a button | Allows all. Only a privacy policy is linked | **Wave 2** |
| [april moon](https://aprilmoon.tokyo/robots.txt) | A small group of houses. States fees, dates and who each room is for | Open except the WordPress admin. Only a privacy policy is linked | **Wave 2** |
| [Modern Living Tokyo](https://modernlivingjapan.com/robots.txt) | 411 rooms on one list page | Open except three paths. **Terms page not read yet** | Next, if its terms allow. Never collect its resident statistics |
| [J&F Plaza](https://jafplaza.com/policy/) | Room tables with rent and fee, one house three minutes from Shinjuku-sanchome | No ban found | First reserve for Wave 2 |
| Tulip, Zest share, Kizunaya, FineSelect, Rose House, R-Share, Community House, Interwhao | Smaller operators. Tulip's 19 rooms on two pages were read correctly | No blanket block. **Terms not read yet** | Reserves for Wave 2, then Wave 5 |
| [Borderless House](https://www.borderless-house.jp/) | Structured data, and resident details we must not collect | No real robots file. None found | Wave 5 |
| [Cross House](https://x-house.co.jp/robots.txt) | City pages load their vacancies through `/ajax/`, which robots.txt closes | [Partners may reuse content](https://lp.x-house.co.jp/agent/jp/) | Ask. The person can still open its pages (door 3) |

**Big open sites. Door 2: looked up live, kept for a day at most**

| Source | What it has (_real_) | robots.txt and terms | When |
| --- | --- | --- | --- |
| [Able](https://www.able.co.jp/policy/) | A letting agent's own site: 17,138 flats in the 23 wards. 1,468 say foreign students are welcome, 1,499 accept two people, 280 both. Says it removes flats it lets, and drops adverts shared with other agents after 14 days | Closes four paths we do not need. The site policy has no ban on reading or reuse | **Wave 1, on from the start** |
| [Housecom](https://www.housecom.jp/robots.txt) | A letting agent with many shops: 179,524 adverts in 19,577 Tokyo buildings, so about 54,000 homes (_my estimate from nine pages_). Every fee, about 18 photos labelled by room, and the next date each vacancy will be confirmed | Closes only scripts, favourites, inquiries and print or PDF pages. No terms page and no ban found. It warns that fake copies of its site exist, so always name it and link to it | **Wave 1, on from the start** |
| [goodroom](https://www.goodrooms.jp/robots.txt) | Curated design and renovated flats: 775 rooms in 442 buildings at ¥150,000 or less with one bedroom or more | Leaves search and detail pages open. The only published terms cover its own subscription stays | **Wave 1, on from the start** |
| [CHINTAI](https://www.chintai.net/site_info/policy/) | 98,258 flats in the 23 wards. Every filter is in the address. Names the agent, opening date, lease, fees and the next update date | Closes only `/inquiry/`. The terms call unauthorised copying infringement; I found no ban on automated reading | Wave 1, **for the owner's own testing only** |
| [Tokyo Sharehouse](https://tokyosharehouse.com/jpn/pages/terms/) | 1,409 houses from many operators. Lists show houses with a free room first, then those opening soon, then full ones, in all 14 areas opened | Open. The terms call unauthorised copying infringement; I found no ban on automated reading | Wave 1, **for the owner's own testing only** |
| [R-Store](https://www.r-store.jp/privacy/) | 826 designer and renovated flats. States whether friends may share, marks taken flats, dates every page | `Allow: /`. Threatens action against copying that the law prohibits; I found no ban on reading or linking | Wave 1, **for the owner's own testing only** |
| Apartment Japan | 3,034 furnished flats. Fair for a few months, very dear for a year | robots.txt says `search=yes, ai-train=no, use=reference`. No ban found | Wave 5, for stays under six months |
| [Mitsui](https://www.mitsui-chintai.co.jp/robots.txt), [Century 21](https://www.century21.jp/robots.txt), 東京R不動産 | High-end towers; a large agency chain; characterful homes | Rights reserved, no ban found. Mitsui closes its photo folder | Wave 5, after a full reading of their terms |

**Sites that refuse robots or reuse. Doors 3 and 4: the person opens them**

| Site | What it says |
| --- | --- |
| [SUUMO](https://cdn.p.recruit.co.jp/terms/suu-t-1003/index.html), [HOME'S](https://www.homes.co.jp/kiyaku/) | Commercial use banned; many paths blocked |
| GaijinPot and Real Estate Japan, one platform | Refused my requests |
| [Hituji](https://www.hituji.jp/about/terms) | Prohibits unpermitted reuse |
| Share Share | Bars named AI bots |
| [Nifty 不動産](https://niftylifestyle.co.jp/term/) | Bans scraping. Its [room-sharing page](https://myhome.nifty.com/rent/ft_sharing/tokyo/) gathers flats from several portals, so it is a good one to open |
| [UR](https://www.ur-net.go.jp/site/guide.html) | No reposting without permission. Worth the detour: its [house-sharing scheme](https://www.ur-net.go.jp/chintai/pdf/whats/details_hs_mh.pdf) lets two friends hold one lease |

**Ask first. One yes here is worth more than ten readers**

| Site | Why ask |
| --- | --- |
| Best-Estate, run by Global Trust Networks | 17,808 Tokyo homes for foreign residents. Its terms want permission for commercial use |
| Arealty | About 12,800 rentals in ten central wards. robots.txt says `search=yes`, but a human check stopped me, so I stopped |
| [Village House](https://www.villagehouse.jp/robots.txt) | Low-cost apartments. Allows ClaudeBot, blocks its API paths, and carries a no-reproduction notice |
| [TOKYO β](https://www.tokyobeta.jp/) | A large share-house operator. robots.txt says `search=yes, ai-input=yes`, yet it refused my reader |
| [GG House](https://gghouse.co.jp/policy/) | About 900 pages in its sitemap. Personal use only without written permission |
| E-Housing, apts.jp, shares.house | Reuse needs permission |

**Checked and left alone**, because the terms or robots.txt rule out reading or reuse: smocca, Canary, Homemate, Mitsubishi Estate, Habyt, airdoor, door.ac, Tokyu Housing Lease, yes1, Shamaison, Apaman Shop, minimini. **Refused or did not load:** OHEYAGO, eheya, Sakura House, Mynavi, a-housing, Pitat. **Next for flats:** Town Housing, the agent behind about half of the CHINTAI adverts I read. Its robots.txt closes the vacancy pages, so only its building pages are open, and I have not shown that they list free flats.

**Rules for opening any page (doors 1 and 2)**

1. Before a reader goes live, read the site's full terms and robots.txt again and record both dates. If they ban automated reading, reuse or commercial use, Matchi does not open the site.
2. Collect facts only: rent, fees, size, station, dates, facilities, stated house rules. Never descriptions, reviews or anything about residents.
3. Every card names the site and the operator, and links to the original page. The person applies there, and Matchi takes no commission.
4. **Photos.**
   - _For ranking:_ look at up to three photos of the inside for every home near the top, on every site Matchi opens. Read each once, keep the numbers, discard the picture. On a site only the person may open, read just the photos on their screen, after they click (2.8). Copyright Act article 30-4 allows copying for analysis; the lawyer confirms it before the public launch.
   - _On cards:_ the person's browser loads the picture straight from the listing's site, and Matchi never stores or serves a copy. `photo_display` decides: `owner` works only on the owner's own Mac, `preview` shows the site's own preview picture and needs the lawyer's yes, `full` needs written permission.
   - _Never_ where robots.txt closes the image folder, or the page says `noimageindex` or `max-image-preview:none`.
5. Use an honest name, open at most one page every 3 seconds and one photo a second, and stop at a 403, a 429, a login or a human check. No disguised browsers, rotating addresses, CAPTCHA solving or bought copies.
6. **Every figure must appear in the page it came from**, and the number of rooms must match the page where it states one. A row that fails is dropped and counted. If more than 2% of a kept source fails, or its room count halves overnight, that source pauses and a repair issue is opened.
7. If a site objects, set `enabled = false` and delete its rows the same day.

**Four more for door 2**

1. Pages are opened only for a person who is searching, or for a watch they set, and only the ones that search needs: at most 90 per site.
2. At most 200 pages a day per site, everyone together. A page opened in the last 24 hours is not opened again. Past the limit, the person gets the link instead. This keeps Matchi from becoming a copy of the site. It is enough for the owner and a small trial; more people need the site's permission, which rule 4 requires by then anyway.
3. Facts and link only, deleted within 24 hours.
4. A site that reserves its rights works only for the owner, testing on their own Mac. I read their message of Dec 26, 2026 as a yes to that for Tokyo Sharehouse, CHINTAI and R-Store, photos included (section 9, item 3). Before anyone else uses one of these, get the site's written permission or the lawyer's answer. Able, Housecom and goodroom, where I found no ban, start on; the other three rules still apply to them.

**Finding more operators.** People's own searches do this. A home from doors 2 to 5 usually names its operator. A name we cannot read yet goes into `source_candidates` with a count, so the next reader is built for the operator that keeps turning up in real results. The [operators' association member list](https://japansharehouseorganization.com/list/) fills gaps. For each: terms check, one sample page through the general reader, a small fix only if it fails, 50 rooms checked, time logged. Aim for 5 by the end of Wave 2 and 20 by the end of Wave 5; if many refuse, the number falls and the log says so.

**Is this what ChatGPT and Claude do?** Door 2 is: open a few pages because one person asked, read them, link to them, forget them. Door 1 keeps a refreshed copy, so it is only for owners' own sites where no ban was found. Neither is used where a site says no, and linking back does not lift a ban.

**Do we need SUUMO?** Less than it seemed. In the 23 wards the open flat sites hold about 17,000 homes (Able), 54,000 (Housecom, all of Tokyo) and 98,000 adverts (CHINTAI). They overlap less than I expected: 3 of 16 Able flats were on Housecom. How much of SUUMO that covers I cannot say, because SUUMO cannot be opened to compare. So SUUMO, HOME'S and GaijinPot stay as doors 3 and 4, and a flat found there is looked up on the open sites (2.8, step 5).

Two sources we control are used for development and tests:

- **`sample-site`**: a small local website in `worker/sample-site/` that behaves like an operator's. Rooms open and close, prices change, and some fees are missing. It exercises real fetching, parsing and checking.
- **`feed`**: a documented CSV/JSON format we can hand to an operator. This is still the best long-term route: it is steadier than reading pages, and it comes with photos.

**Sample data cannot reach production.** The seed command refuses a non-local database using the existing `assertLocalDatabaseUrl`. The API refuses to start with `HOMES_SAMPLE=1` when `NODE_ENV=production`, and otherwise filters `kind = 'sample'`. Every sample card carries a "Sample home" label.

### 2.7 Accounts, memory and entitlements

- **Cookies.** The site and the API are on separate `vercel.app` addresses, which browsers treat as unrelated sites. Use one bought domain: `www.` for web, `api.` for the API, with a cookie on the parent domain and CORS credentials for that one origin. The same domain is needed for email and passkeys anyway. Locally, `localhost:3000` and `:4000` already count as one site.
- **Today a session id is the only key to a conversation** (_read_). Rule from Wave 4, enforced in one function used by every route including fork, outcome and events: a session with an owner needs that owner's cookie; one without an owner keeps today's behaviour. Someone else's session returns 404.
- **Claiming** sets `account_id` where it is null, in one statement, so it cannot be stolen or claimed twice.
- **Memory is the evidence log, kept.** `memories (account_id, memory_id, item jsonb, source_session, created_at)` holds profile facts and evidence items. A new conversation replays them with ids `m_<id>`. Because evidence carries its own numbers, this needs nothing else. Limits: the newest 60 items, and items over 180 days old load at `weak` strength, since tastes and budgets change.
- **Deleting a memory** deletes the row and calls `removeEvidence` on open conversations that use it.
- **Account deletion** cascades by foreign key and also removes `agent_events`, `session_outcomes` and Stripe and push records for its sessions.
- **Entitlements** are rows (`account_id, feature, source: 'grant'|'subscription', until`). Before billing exists, access is granted by hand.
- **Quotas** (initial, configurable): 60 turns a day, 40 taste comparisons a day, 20 on-demand checks an hour. `usage_ledger` records account, kind, units, tokens and yen for every one.

### 2.8 One search, five doors

**Step 0 · Understand the request, whoever makes it.** The chat model turns the words into the `Profile` in 2.4: who, money, where, how long, what kind of home, and wishes. Code does everything after that. Four rules keep it general:

- **An answer first, not an interview.** Only a budget and some idea of where are needed. Anything else missing is assumed, said in one line and easy to change. With no budget and "as cheap as possible", use the middle rent of what fits.
- **No wish is dropped.** If a fact covers it, it becomes a `Wish`. If our neighbourhood engine covers it (quiet, green, near a supermarket), it goes there. If neither does ("room for a surfboard"), it becomes an open wish: checked on the likeliest homes in Wave 2, added to the drafted question, and shown as "I can't tell from the adverts".
- **Musts and wants differ.** A must rules out a home whose advert says no. If the advert says nothing, it depends on the fact. Silence about a lift means unknown: the home stays, ranks lower, and the question is asked. Silence about pets or instruments usually means no: those homes are left out and counted, with "212 adverts don't mention pets. Show them".
- **Say what is out of reach.** Buying, commercial leases, stays under a month, and places our station times don't cover get one plain sentence and the nearest thing Matchi can do. Flats are usually advertised only one or two months before they are free (_guess_), so someone moving in five months sees today's homes as a guide to prices, and a watch that starts in time.

**Step 1 · Decide where to look.**

- _Destinations given:_ for each station, take each person's train time plus 10 minutes of walking, and keep the station if everyone stays inside their limit (30 minutes on the train when none is given).
- _Named places given:_ keep the stations there, and every home within the stated walk (15 minutes when none is given).
- _Neither:_ the neighbourhood engine ranks areas from what the person said about daily life, and Matchi takes the best six. "Anywhere in Tokyo" is allowed.

Group what is left by ward, and by each site's own areas. `station_groups.ward_code` and `station_travel_times` already hold everything needed. Matchi says which wards it chose and why, and the person can change them. If many wards are left, the areas the neighbourhood engine likes best are read first.

**Step 2 · Write one address per site**, with wards, layout and the musts set as the site's own filters. Wants never become filters: a good home whose agent forgot to tick a box would vanish. The formats are in section 12.

**Then read in the right order.** Up to 30 list pages per flat site.

- If everything within budget fits in that, read all of it. Able does: cheapest first, stopping where rents pass the budget. Twelve different requests took one to six pages each.
- If not (Housecom, CHINTAI), read in bands from the top of the budget down: 85–100%, then 70–85%, and so on. That is where people end up renting (3.1). With a quarter of the pages read, at least one of a person's five favourites had turned up 90% of the time in this order, 86% in random order and 62% cheapest first (_simulated_).
- Say what was left: "I read 300 of about 900 flats at Housecom", with **Read more**.
- When more than about 300 homes fit, ask the one question that would narrow them most ("Would you give up a separate bath?"), chosen by its value as in 3.5. When fewer than ten fit, go straight to near misses (5.5).

**Step 3 · Open the doors.** Stored homes answer at once. The rest stream in underneath.

- **Door 1, owners' sites.** Already in Postgres.
- **Door 2, a live look.** Read lists first, then only the houses that still fit. A list card already shows the rent range, stations with walking times, and who may live there, so most houses drop out before their page is opened. Where a site lists free homes first, stop at the first full one.

  | The live look on Dec 25, 2026 (_real_) | |
  | --- | --- |
  | List pages opened, 14 areas | 34 |
  | Houses on them | 340 |
  | Free or opening soon | 277 |
  | Left after house rules, rent range and commute | 56 |
  | With two private rooms at or under the budget, all in | 28, from 19 operators |

  Flats need far fewer pages, because the filters sit in the address:

  | The same request for flats, two bedrooms (_real_) | Able | CHINTAI |
  | --- | --- | --- |
  | Pages read, about how long | 1, one second | 10, 40 seconds |
  | Flats on them | 79 | 168, or 149 without repeats |
  | At or under ¥200,000 a month for two, all in | 23 | 130 different flats, all within 40 minutes for both people |

  I also tested reading order for share houses: shortest commute first, biggest house first, and mixes of both. None did much better than random, so there is no clever shortcut. Coverage comes from reading the pages, which is why results stream in.
- **Door 3, your browser.** For each closed site the page shows one link with the filters set. The person clicks it, and the browser extension reads the page that opens, with the same reader, inside their browser. Only facts and links reach Matchi; the page itself never does. The homes appear in the ranking at once, and a small "Matchi: #2 for you" sits beside each good one on the site's own page, next to the site's own photos. The person turns to the next page themselves, and each one is read as it opens.

  The extension **opens nothing, clicks nothing and fetches nothing**. It reads only tabs opened from Matchi, or when its icon is clicked; a switch per site lets it read while the person browses. It talks to the open Matchi tab, so it holds no key and no login. This matters: an extension that turned pages by itself would be a scraper using the person's name. It asks for access to one site at a time, never to all of them.

  **Its photos, with one more click (Wave 2, task 2.7).** When the person clicks the icon, the extension takes a picture of the visible part of the tab, cuts out the photos and sends only those cuttings to the photo model, which keeps the numbers and drops them. [Chrome allows this](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) only after a click and only until that tab leaves the site, at most twice a second, so one click covers every home opened in that tab. A photo belongs to the home whose block it sits in, and on a home's own page to that home. Find the crop by dividing the picture's width by the window's, never from the screen's stated pixel ratio: that mistake turned my first score into a coin toss. After the fix, 135 of 135 photos were read, under half a second a look, with nothing fetched (_real_ photos, on a page I built).

  Without the extension, the old way still works: select all, copy, paste into the chat box. On a phone, Wave 2 adds an iPhone Shortcut in Safari's share sheet, Android share, and a screenshot.
- **Door 4, your inbox.** The other way to stop pasting, set up once. Matchi gives the person a private address. They set up SUUMO's or HOME'S own new-listing emails to go there, so the site itself sends new homes. This is the only way to hear about new homes on a closed site without opening it.
- **Door 5, an agent.** Agents see REINS, a database the public cannot. Matchi writes the message, the person sends it, and whatever comes back (a link, a flyer, a photo) is dropped into the chat. The message also lists the person's own finds, because most agents can arrange homes that other agents advertise.

  > 友人と2人で住むお部屋を探しています。{間取り}で、2部屋とももう一方の部屋を通らずに入れる間取り、ルームシェア可の物件を希望します。管理費込みで月{合計}円まで、{駅A}まで{分}分以内、{駅B}まで{分}分以内、入居は{時期}、期間は{年数}です。初期費用は1人{金額}円までに抑えたいです。該当する物件の空室状況、初期費用の内訳、ルームシェアの可否を教えていただけますか。次の物件も気になっています：{リンク}

**Step 4 · Read and check** every page the same way, whichever door it came through (2.9), and make a first ranking from the facts on the lists.

**Step 5 · Prove it at the source, or find its other adverts.** `sameHome` looks for a portal's share-house room on an owner's site we read. When it finds one, the owner's page decides: free or not, the date, the price for this stay, the house rules. In the test, all 42 confirmed rooms from one operator matched on room number, and 39 on size as well. The other three were the portal's own typing mistakes. When the operator is not one we read, its name goes to `source_candidates`. Reading four owners' sites (BeGood, COURI, Come on UP, april moon) would let Matchi confirm 13 of the 28 houses above.

Most flats have no owner's page we can read, but many have several adverts. For the five flats nearest the top, and up to ten that a person brings from a closed site, Matchi runs one narrow search on the open flat sites: the same ward, with size and rent just around it. That takes one to three pages. The cheapest advert updated in the last seven days goes on the card, and the rest are listed beneath it. Of 15 free flats taken at random from R-Store, at least 7 were on CHINTAI the same day: five at the same rent, two for ¥6,000 and ¥10,000 a month less. I read at most three pages for each, so the true share is probably higher.

| What is known | Words on the card | Can it be a pick? |
| --- | --- | --- |
| Its owner's own page showed it free, inside that source's time limit | "Free on Oakhouse, checked 20 min ago" | Yes |
| A flat, advertised by a named agent, updated in the last seven days and opened today | "Able advertises it, updated today. Ask if it's still free", with the question written | Yes. Only the agent can say more |
| You opened it yourself today | "On SUUMO when you opened it at 14:05" | Yes, in your results only, for 24 hours. A suspiciously low rent needs a question first |
| A share house only a portal shows, or an older advert for a flat | "Tokyo Sharehouse says it's free. I couldn't check with the owner" | Not yet. It sits in the list at its true rank: "If it's still free, this would be your #1", with the question written |
| Someone reported it gone | "Reported gone today" | No. It drops to the end of the list until a check passes |

**Step 6 · Look closer at the homes that matter.** Lists lack most fees and any photo of the inside. So after the first ranking, Matchi opens the pages of the homes likeliest to enter the first twenty: at most 24, most likely first. From each it takes the missing fees and facts, up to three photos of the inside for style (3.5), the floor plan if people need their own doors (2.10), and the preview picture for the card. Then it ranks again. Read side by side on three sites, that is about 30 seconds.

An open wish is checked here too, from Wave 2. One model call sees the stated facts, the plan and the photos of up to twelve homes, and answers yes, no or unclear for each wish, naming the photo or fact it used. It can return nothing else, so text in an advert cannot steer it. The answers stay in that conversation.

**Step 7 · Say what was covered.** Every answer ends with one line from `source_pages`: "I compared 214 homes from 6 sites. SUUMO and GaijinPot aren't in yet: open these two links." Code fills in the numbers, never the model.

**"Was it still there?"** When someone returns from an outside link, the card asks once: *Still there · Gone · Different price*. "Gone" takes that home out of everyone's picks until a check passes. Nothing else is shared. Every answer also corrects `still_free`, so a site's word counts for as much as it has earned.

**Safety of handed-over pages.** They are parsed in a detached document of at most 5 MB, where scripts never run, and never inserted into our page. The server checks every row again, accepts at most 200 rooms a time, and keeps links only to web addresses. Homes stay private to that conversation and are never pooled.

**The test that matters:** when someone has already found a home by hand, Matchi's answer must contain that home or one they prefer. It has to beat an afternoon of their own searching.

### 2.9 The general reader

One piece of code turns any listing page into rooms. It has no site-specific rules, calls no model and costs nothing. This is how the prototype worked.

1. **Build a small tree** of tags, class names, links and text. Skip `script`, `style`, `svg`, `template`, `select`, `nav` and `footer`. Keep three class names per tag at most, and ignore ones that mark state (`active`, `first`, `odd`, `new`) or contain three digits in a row.
2. **Find money:** `¥93,000`, `93,000円`, `9.3万円`, `93,000 yen`, `JPY 93,000`.
3. **Name each amount** by the nearest word in the 30 characters before it, ignoring case: rent (賃料, 家賃, 月額, rent, monthly), fee (共益費, 管理費, common, management, utilities, 水道光熱), or neither (敷金, 礼金, 保証金, deposit, key money, 初期, 契約, 事務, 手数料, 保険, 割引, キャンペーン, 清掃, cleaning). Also accept `157,000円 / 18,000円` and `15.8万円 （12,000円）` as rent then fee, when the second is under 60% of the first. Ignore spaces inside a label (「賃 料」). An amount labelled 合計 or "total" is the stated total, never the rent.
4. **Find the repeated block.** Under every parent, group children that look alike. A group counts if at least two of its blocks hold a rent plus a size, tatami count or fee.
5. **Score each group:** `n^0.6 × (1 + facts per block)^1.6 × share of blocks that differ`, times 0.35 if most blocks hold several rents. Facts are fee, size, layout, status and date.
6. **Take the best kind of block everywhere it occurs** on the page. Drop wrappers that contain other blocks. Open a building that holds several rents and read the rooms inside it.
7. **Look alike means same tag and classes.** If classes are missing, compare shape instead: the tag and the kinds of children two levels down. Some browsers may drop class names when copying. Without classes the first rule fell to 31 of 72 rows; with shape it kept 70 (_real_).

**Checks, which know nothing about any site.** A fee must be under 60% of rent. Rent plus fee must equal a stated total. A share-house room is 3.5 to 35 m². A row describes one room. The count must match the page's own number of free rooms. If more than a tenth of a new page's rows fail, nothing from it is used.

8. **Column names in a header row.** If a block's amounts have no words before them, look up to three levels up for an earlier element that names money columns and holds no money itself. If it names as many amounts as the block has, take the names in order.
9. **Only one room on the page.** If no block repeats, take the smallest element that holds exactly one rent and at least one other fact.

| Test on real pages | First version | After four general fixes |
| --- | --- | --- |
| Ten pages, six operators it had never seen | 49 of 53 rooms right | 50 of 53 |
| 56 portal pages it had never seen | 142 of 169 | **164 of 169** |
| Nine tables on BeGood's own site | 0 of 211, no fees read | **211 of 211** |
| 163 flats on ten CHINTAI pages | 18 of 163, the fee missed | **163 of 163**, after accepting a fee in brackets |
| 79 flats on one Able page | 0 of 79 | 0 of 79. Its own ten-line fix reads all 79 |
| Wrong rows across nine pages, after the checks | 8 of 9 rejected. **One got through** | Same |
| Copy and paste against opening directly, five sites | 72 of 72 identical, nearly all links kept, about 0.3 seconds | Same |

The four fixes are rules 8 and 9 and the last two sentences of rule 3. The bracket form in rule 3 came fifth, for CHINTAI; it left 1,844 rows on 356 saved pages unchanged. I wrote them all after seeing these pages fail, so only the first column is a blind result. Wave 1 repeats the test on ten new pages.

**Known gaps, to close in Wave 1**

| Gap | Fix |
| --- | --- |
| Kizunaya's rent and fee are still swapped. The checks reject the row | Its own small fix, or leave the site out |
| Lists of **houses** show a rent range, not rooms. My best general attempt read 220 of 340 correctly | `ReadResult.houses` holds name, rent range, stations and rules. Portals get a small fix for their list; one of about 12 lines read all 340 of Tokyo Sharehouse's |
| "Nearby homes" beat the real rooms (Oakhouse's apartment page) | Prefer the group whose count matches the page's stated number, then the one under the main heading |
| Identical rooms merged into one | Count them instead: "4 like this" |
| A discount offer inside a listing counts as another rent, so the whole listing is dropped (Able) | Its own fix, which starts from the room row and ignores the offers |
| Photos and plans attached to the wrong flat. My first try took the nearest link and got every one wrong | Use the listing number inside the photo's own block |
| Mistakes on the page itself. One portal listed rooms of 14,000 m² | The size check rejects them; the owner's page had the right size |

For a page read by the extension, the site is its address. For a pasted page, it is recognised from the links inside. A site that still fails gets a small `fix` in its own file, written by the coding agent and tested on a hand-written copy of the page.

### 2.10 Reading a floor plan

Only when each person needs their own door, only for homes that get a closer look (2.8, step 6), for about ¥0.1 each. Where a site's plans may not be read, steps 4 and 5 decide, unless the same flat is also on Able.

1. The advert usually states the rooms in words, such as `DK8.5･洋4.5･洋4.5`. Those sizes come free.
2. The vision model copies the plan into data: each room, its size, and which spaces its doors open to. **It is not asked for a verdict.** Our code walks from the entrance and marks a bedroom `ownDoor` if it can be reached without crossing another bedroom.
3. The sizes it read must match the words. If they don't, or the plan is unreadable, `ownDoor` stays unknown.
4. Until the plan is read, use rough odds from the 82 floor plans I looked at: a 2K built in the last 20 years, 2%; an older 2K, 80%; 2DK, 2LDK and larger, 75%.
5. If a flat that would be a pick is still unknown, the card links to the plan and asks: "Can you reach both bedrooms without crossing one of them?" One tap settles it for that person.

I have not tested the model on floor plans. Task 1.14 does, on 40 plans labelled by eye. If it fails, steps 4 and 5 still work.

---

## 3. Ranking and taste

Everything is in yen per month. `B` is the monthly budget, which is also the engine's `scale`.

### 3.1 Utility of a home

For particle `i` and home `h` (a house with one of its rooms):

```
U_ih = + ρ_i · max(0, B − M_h)            money left under the budget
       − λ_i · max(0, M_h − B)            monthly bill above it
       − N_h − X_ih                       one-off costs, spread over the stay; unknown part
       + δ_i · (M_h − E_h)                dearer or cheaper than its facts explain
       − c_i · H_h − γ_i c_i · O_h        commute hours; hours beyond the person's cap
       + Σ_j θ_ij · a_jh                  the locality's 13 features, unchanged
       + θ_i,walk · sat(walk_h, 10)       this building's walk REPLACES the area's
       + θ_i,taste · t_ih + θ_i,cond · c_h + θ_i,size · r_h + θ_i,own · o_h + θ_i,shared · g_h
       + θ_i,wish · w_h                   the wishes it meets
```

| Symbol | Definition |
| --- | --- |
| `M_h` | rent + common fee + flat utilities, where known, **at the price for a stay of `D` months** (`rent_terms`). A room that cannot be rented for `D` months is left out, and the reason is counted |
| `D` | stay in months, one for the whole search. Until stated: 24 for a flat, a house or no stated kind, because flats are usually let for two years ([Japan Property Management Association](https://kurashitokanri.jpm.jp/posts/rental-long-term-pros-cons-duration)); 12 when only share houses are wanted. The card says it is assumed |
| `N_h` | `(M_h · max(0, D_min − D) + S_h + R_h · floor((D−1)/T_h)) / D` |
| `ρ_i` | what a yen saved below the budget is worth: lognormal, mean 0.15, spread 0.5, at most 1.5. What the person says moves the mean: 0.3 when saving matters, 0.45 a lot, 0.8 above all, 1.2 "as cheap as possible", 0.08 when it hardly matters (_guesses_). It moves the mean, not the evidence, because so few renters care that a plain statement would be taken for a slip |
| `E_h` | the rent its size, building year, walk, commute and its area's usual rent would explain, fitted on this search's homes of the same kind once there are 50, else 3.6 |
| `δ_i` | lognormal, mean 0.3, spread 0.5. A home that is cheap for its facts usually has a reason, but at 0.5 it buried real bargains under dearer old flats. Once photos of the inside have been read, 0.4 of that (_guess_) |
| `w_h` | `Σ s_k p_k / max(4, Σ s_k)` over the wants: `s_k` is 1, or 2 for "a lot"; `p_k` is below |
| `S_h` | known money that does not come back: key money, agency, guarantor, contract, cleaning. For a flat without furniture, add ¥90,000 per home and ¥40,000 per person for beds, a fridge, a washing machine and lights (_guess_; shown as Matchi's estimate, and the person can change it) |
| `R_h`, `T_h` | renewal fee and contract length |
| `r_h` | `sat(max(0, m² per person − 5), 35)`: nine tenths at 40 m², the government's target for one person in a city |
| `c_h` | from photos where there are any of the inside; else `max(0.34, 0.66 − 0.0075 · age)`, 0.5 if the year is unknown, fitted on 60 real flats that have both |
| `o_h` | 0.5 own bath + 0.3 own toilet + 0.2 own kitchen |
| `g_h` | share houses only: average of `sat(facility count, 5)` and `clamp(1 − residents per shower / 15)` |
| `sat(x, k)` | the engine's `saturate`: `1 − 10^(−x/k)` |

The **deposit is not in `N_h`**. It counts towards cash needed at move-in, which is what `moveInBudget` limits. If a listing states that part of it is kept (敷引, 償却), the adapter records that part under `cleaning`, so it is counted as lost.

`X_ih` is the unknown part: missing recurring fees at their monthly amount, plus missing one-off fees divided by `D`.

**Commute.** `H_h` is recomputed for the house from its own stations and stated walk. It passes through `localityCommute` as a locality with a single sample point, so no new commute code is needed. Both the area's commute and its walk are replaced, so neither counts twice (problem 4). As today, a walk affects time through `c` and dislike of walking through `θ.walk`.

**How sure a wish is met (`p_k`).** 1 if the advert states it, 0 if it says no. If it says nothing: 0.4 for equipment and conditions, 0.1 where silence usually means no (_guesses_, then learned from homes advertised twice: how often one advert states what the other leaves out). A number that misses its limit falls from 1 to 0 over the next 25%, so 34 m² is nearly 35. An "avoid" counts `1 − p_k`. One want met is worth about 3% of the budget. A must nobody mentions costs `0.25 · B · (1 − p_k)` in the noisy draws.

**People rent near their budget, not at the bottom of the market.** The last draft had `ρ = 1`: every yen saved was worth a yen. The check is `pnpm eval:homes --crowd --real`: invented people, drawn from the starting assumptions, choose among the real homes stored for the twelve requests and for fresh ones. Measured on real homes on Dec 27, 2026, on one copy of 5,723 houses and 9,218 rooms, for the 37 requests with ten or more homes that fit and a stay of a year or more, or none stated:

| | Rent paid ÷ budget | In a building up to 10 years old | m² each |
| --- | --- | --- | --- |
| The first shipped numbers (`ρ` 0.3, size 24%, condition 13%, 12 months) | 72% | 34% | 17 |
| The numbers here, still 12 months | 81% | 55% | 21 |
| **Now** (24 months) | **82%** | **54%** | **22** |
| Our first twenty, now | 88% | 51% | 20 |
| A home picked at random from what fits | 79% | 34% | 19 |
| Surveyed renters under 30 ([at home 2023](https://athome-inc.jp/wp-content/themes/news/pdf/under30-202311/under30-202311.pdf), 2,013 people, all Japan) | 99–106% of the rent they had planned | About half | |

So price alone no longer lifts a home, and quality decides. The check still fails: it asks for 85–97%, and with stays under a year included the crowd pays 80%. It cannot reach 100%, because homes over the budget are filtered out. This is fitted to a crowd, never to one person; someone who prefers saving shows it with a word or a tap, and `ρ` moves.

**New preference priors.** Lognormal, median as a share of budget: room size 36% and condition 45%, both from what the market charges for size and age and from the check above, measured on real homes on Dec 27, 2026 (condition looks large because real homes differ in only a third of its scale); taste 12%, own facilities 10%, shared space 6%, wishes 12%, which are guesses on the same scale. Spread 0.9, with the engine's usual 15% chance that a feature hardly matters. Test: repeat the home simulation with each halved and doubled; if top-3 regret moves by more than 10%, ask an importance question earlier for that term.

They use their own random stream and do **not** depend on affluence or appetite. In `rejuvenate`, they move only when the log contains home evidence, from a separate stream, with their prior density summed separately. Existing neighbourhood sessions therefore stay **bit-for-bit identical**, which Wave 0 must show.

**Searching as a group.** With `party.people = n > 1`, a candidate depends on whether each person needs their own door.

- **They do** (friends, flatmates): `n` different private rooms in one house, all free by the move-in date and within `maxGapDays` of each other (45 to start), or one flat or house with at least `n` bedrooms, each with its own door, and every cost divided by `n`. If the advert does not say that friends may share, it stays in with "Ask whether friends can share", because many landlords refuse.
- **They don't** (a couple, a family): one home with at least the bedrooms and size they asked for, one for a couple when nothing is said, or one share-house room that accepts couples. Costs are not divided.

**A door each.** Bedroom counts mislead. In most newer 2K flats the second bedroom is reached through the first, so one person walks through the other's room (2.10). A flat whose plan shows that is left out and counted: "14 two-room flats left out: one bedroom leads through the other." While the plan is unread, the odds in 2.10 enter the noise, and a miss costs `0.25 · B`, the same as a home that turns out to be gone. For `r_h`, each person's size is their own bedroom, and the group takes the smaller one; if sizes are unknown, use 35% of the flat (_guess_). A bedroom under 3 tatami, about 5 m², is named as the compromise.

When people split a home, every limit is checked **per person**: each room against each person's budget, and each share of the move-in cash. If it is unclear whether an amount means each or in total, Matchi asks, since it halves or doubles the search. `maxDeposit` and `maxKeyMoney` of zero are firm limits; an unknown deposit does not pass as zero.

Each person's commute is worked out separately, and someone with no destination has none. The group's value is the average over people, and the card shows every time, so a home that is easy for one and long for the other is plain to see. In a house with many open rooms, only each person's five best rooms are paired.

For friends, a house with too few rooms free goes under **Worth waiting for**: "One room is free. I'll tell you if a second opens."

### 3.2 Evidence that outlives a listing (problem 1)

`choose_home` and `reject_home` store a `HomeVector`: the numbers that home had when the person judged it. The likelihood is the existing choice rule, computed from the stored numbers:

```
P(chosen | set) = softmax over the set of U_i(vector) / β,     β = betaShare · B (0.04 · B today)
```

Replay needs no inventory. The judgement also stays tied to what was on screen: if rent later changes, or the person changes jobs, an old choice is not reinterpreted. The taste value inside the vector is the average at that time. That loses a little information if taste is later corrected, which I accept for exact replay.

**A reason makes a rejection far more useful.** Let `d_r` be how much worse the rejected home is than the best of its set on the terms behind reason `r`, for particle `i`. Then

```
P(reason = r) = softmax over reasons of max(0, d_r) / β
```

multiplies the usual rejection likelihood. "Too expensive" moves money sensitivity, and "too far" moves the value of time. "Looks" also asks one follow-up with that home's photos, saved as `pick_style`.

### 3.3 Noise, keyed by identity (problems 2 and 3)

Areas keep their current noise. Homes use the existing `keySeed(seed, salt, roomId)` with a stable room id, so adding or removing other homes never changes a home's draw.

| Uncertainty | Model |
| --- | --- |
| Known rent | None |
| Unknown fees | Each has `p_zero`, a median and a spread in `fee_priors`. Their sum has mean `E` and variance `V`; draw `X = E · exp(s z − s²/2)` with `s² = ln(1 + V/E²)`. The same form as today's rent noise |
| Listing may be gone | `P(gone) = 1 − q · exp(−Δt / τ)`, both per source. `Δt` is time since last seen or checked. `q` is `still_free`: how often that source's "free" proves true. It is 1 for an owner's own page, 0.74 for Tokyo Sharehouse (54 of 73, _real_), 0.7 for an agent's advert and 0.8 for a page the person opened today (both _guesses_). An advert past the date on which its agent promised to confirm it (Housecom and CHINTAI print one) starts at 0.5. A gone draw costs `0.25 · B`. `τ` starts at 14 days (_guess_). Both are re-estimated from checks and from "Was it still there?" |
| A bedroom may be a passage | When each person needs a door, until the plan is read: the odds in 2.10. A miss costs `0.25 · B` |
| A must the advert doesn't mention | `1 − p_k` from 3.1. A miss costs `0.25 · B` |
| Few or poor photos | Extra spread `σ_h` on the taste score (3.5), and `condition_sd` on condition |
| Commute | The existing calibrated spread per locality |

An unknown fee is never zero. It adds its expected cost **and** its spread, and it is named on the card. `fee_priors` starts hand-set and is refitted nightly from known fees once a home type has 200 rooms.

**Firm limits.** Monthly budget compares with `M_h` plus the draw for an unknown common fee. Move-in budget compares with known cash plus the unknown draw. Both keep the engine's existing 80% confidence rule. If a home passes only because a fee is unknown, the card says so.

### 3.4 From 100,000 rooms to a ranked list

1. **Filter** in memory: this conversation's handed-over homes and every unexpired home from an enabled source; then home type, musts, house rules the person can meet, move-in date, named places, firm limits. Count each exclusion so "why isn't X here?" has an answer.
2. **Score** every remaining house, using its best room, under the average belief and under 64 particles drawn by weight. Take the top 50 by average, then fill to **200 houses** by taking turns down each particle's list. A house keeps up to two rooms if different particles preferred different ones.
3. **Rank** with all 4,000 particles, noise-free for learning and noisy for confidence.
4. **Merge rooms into houses:** in each particle a house is worth its best room.
5. **One order for everything.** Homes are sorted by their average value over the particles: the 200 from step 3 first, the rest by the average belief. **The picks are the first three that pass the gate**, at most one per house and two per operator. I also tried choosing the three as a varied set, which the engine can do for areas. It caught a favourite 61, 45 and 37% of the time against 57, 43 and 37%, which is not worth a second order (_simulated_).

**The list.** Every home that passes the filters appears in it exactly once, twenty at a time, with the total at the top. Homes in one building with the same layout, about the same size and rent within 3% share a row: "4 like this". The person can sort by monthly cost, move-in cost, commute, size or newest, and filter by any fact or by "confirmed today". A home left out for silence on a must is counted and one tap away. Paging, sorting and filtering are arithmetic on homes already in memory, so they cost nothing.

| The first … homes include at least one of the five a person would ask about | 3 | 5 | 10 | 20 | 30 |
| --- | --- | --- | --- | --- | --- |
| On the first answer | 35–57% | 48–69% | 69–83% | 86–93% | 93–96% |
| After picking the best of five homes, twice | 55–78% | 66–84% | 76–90% | 87–94% | 92–97% |

_Simulated: real flats from Able for the seven requests with 40 or more that fit, 250 invented people each. The range covers how much a person cares about things we can't see, from 15% of the budget down to 5%._ Two lessons. A list is needed. And whatever turns an unseen quality into a seen one, such as a look at the photos, is worth as much as two reactions.

**What the person sees (problem 5):** `pNear(h) = P(max U − U_h ≤ 0.03 · B)`. On an ¥80,000 budget: "72% likely to be within ¥2,400 a month of the best home we know". It has the same meaning for one listing or fifty similar ones.

**Gate for the picks.** A pick must be open, and its evidence must reach the top half of the table in 2.8: seen on its owner's own page within that source's `check_max_age_minutes`; for a flat, advertised by a named agent with an update in the last seven days and opened today; or opened by this person in the last 24 hours. If `bait_risk ≥ 0.5` it needs a passed check within 6 hours, and a home from a closed site stays in the list until someone confirms it. A home that fails the gate keeps its true place in the list. Its row says why and carries the question to send: "If it's still free, this would be your #1." A check is queued where one is possible.

**Stopping and asking.** Every row has "I'd ask about this" and "Not for me", so people teach Matchi while they look, without being interviewed. Ending on noisy risk would never work here, because no question resolves an unknown fee. Homes stop when _learnable_ risk (the same set risk on noise-free utilities) is under 1% of budget, or the best question is worth under 0.1%, or six questions were asked. Retuning in Wave 3: run the home simulation with `--no-stop`, plot regret saved per extra question, and set the threshold where one more question saves under ¥300 a month.

**Rooms that open soon** compete in the same list when their opening date is no later than the person's latest move-in date. The card says "Opens 25 Jan". With no date given, Matchi assumes up to 60 days and says so. Between two near-equal homes, the sooner one is shown first.

**Full houses (problem 6).** These never enter the list. They are priced from the last known rents of their own comparable rooms, as a lognormal with that median and spread (minimum 8%). With no history, the price comes from the rent regression in 3.6 with its error. A house appears under **Worth waiting for** if it beats the current top pick in more than half the draws: "If a room opens near ¥72k (¥66–79k), it would beat your top pick. Shall I watch it?"

The chance of an opening comes from that operator's own record: `1 − exp(−rate × rooms × days)`, where `rate` is openings per room per day in `room_changes`. With under 60 days of history it is stated as unknown.

### 3.5 Taste

**Which photos.** For a flat: the main room, then the kitchen, then the bath, at most three. Those are also what renters most ask to see: bath, toilet, kitchen ([at home, Dec 2026](https://www.athome.co.jp/corporate/news/data/questionnaire/online-chintai-202612/)). The bath counts for condition, not style. If the advert says the photos show another room in the building, the card says so and they count half. Use copies at least 240 pixels wide: the score is 97% there, 92% at 160, 88% at 120 and 80% at 60 (_real_).

**Keep only photos of rooms.** Operators' photo sets also contain floor plans, QR codes, washing machines and building fronts (_real_). The photo model separates these from rooms almost perfectly (0.99 on a 61-photo sample), so it also sorts photos the site left without a label.

**From photo to style numbers.** Each photo is embedded (768 numbers), the average for its room type is subtracted, and it is projected onto the `K = 12` directions in which room photos differ most. All 12 are divided by **one shared factor**. They are _not_ rescaled to equal spread.

That last point corrects an error in the first draft. Rescaling each direction makes meaningless variation count as much as real style. On real photos from one operator, tested only on houses not learned from, it cost 9 to 12 points:

| After this many liked and disliked photos | 1 | 2 | 3 | 5 | 8 |
| --- | --- | --- | --- | --- | --- |
| First draft (equal spread) | 63% | 68% | 72% | 77% | 81% |
| Now (one shared factor) | 73% | 80% | 84% | 88% | 90% |

A house is the weighted average of its photos: lounge 0.5, kitchen 0.25, room 0.25 for share houses; room 0.6, kitchen 0.4 for apartments; reweighted over what exists. `K` is chosen from 8, 12, 16 and 24 on the owner's pairs in Wave 3.

**Style words.** Each of about 40 words has three short descriptions of the look and three of its opposite, for example "a modern stylish room" against "an old dated room". A photo's **word score** is how much closer it sits to the first set, standardised over the reference photos. No training is needed, and it runs free on the Mac. A word can also be taught by marked photos (below); it is stored and used the same way.

**What the person likes** has two parts: the words they state, and a direction `w` learned from taps.

```
v_h = (z_h, scores of the stated words)            a_i = (w_i, g · sign of each stated word)
pick_style:  P(chosen c | shown set) = exp(a·v_c) / Σ exp(a·v)      one factor per chosen photo
```

`g` starts at 1.5. `w` has prior `N(0, τ²I)` with `τ² = 4/K`, and **a quarter of that once any word is stated**. In the photo test, a tighter leash was clearly needed: with the wide prior, ten noisy taps dragged a stated "modern, not dated" down from 94% to 84%; with the tighter one it held at 92%. Both numbers are tuned on the owner's pairs in Wave 3.

So Matchi **asks for a few words first** and uses photos to refine. Someone who cannot put it into words can start with the photo grid, and is told it takes more taps.

Each factor uses the engine's strength and source weights. A photo tap counts most, and enlarging a photo least (stored as an `implicit` pick against the other photos on screen). Newton's method finds the best `w` and its uncertainty `Σ` in under 1 ms. Items are applied in id order, so replay is exact.

**Each particle gets its own taste**, `w_i = w + L e_i`, with `LLᵀ = Σ` and `e_i` keyed by `(seed, "taste", i)`. Then

```
s_ih = a_i · v_h + σ_h ε_ih            t_ih = Φ( s_ih / √(a_iᵀ R a_i) )
```

**This fixes the scale (problem 7).** `R` is the covariance of `v` across a frozen reference set. `t` is "the share of reference homes this person would like less than this one". It stays between 0 and 1 and does not move when inventory changes. `θ.taste` therefore always means the yen value of going from the least-liked to the most-liked look.

With no picks, every home averages 0.5 with wide uncertainty. Taste then changes no order but makes photo questions valuable, which is the right behaviour at the start. Carrying the uncertainty beat a single best guess in all eight simulated settings after 3 or 11 picks. When looks were worth 12% of budget, 11 picks cut average top-3 regret from about ¥1,200–1,400 to ¥280–300 a month (_measured, synthetic_).

**Changing the embedding model** creates a new `taste_spaces` row. Reference photos are embedded in both, a matrix from old style numbers to new is fitted, and stored picks are translated through it. Switch only if translated picks keep at least 95% of their held-out agreement.

**The word list:** _modern, minimal, warm wood, concrete, retro, traditional, dated, bright, moody, cosy, colourful_ and so on. The chat model picks from this list when someone describes a style, so "modern, cool, not dated" becomes `modern +, character +, dated −` and changes the **first** ranking, in Wave 1. If a phrase has no match, Matchi says so and logs it for the next list. Only "modern" against "dated", and "has character", have been tested on real photos so far. Every word must pass a check on 30 marked homes before it can affect ranking.

**Photos or building age?** The last draft looked at photos only on owners' sites and a few Able flats, and judged "modern" elsewhere by the building's year. I tested that on 63 flats from Able and Housecom, labelled by eye before I saw their age.

| How often each puts a modern flat above a dated one (90% interval, _real_) | Building year | Photos |
| --- | --- | --- |
| All 63 | 92% (84–97) | **96%** (90–100) |
| Built before 2000: 23 flats, 3 of them modern inside | 27% (7–51) | **97%** (90–100) |
| Built 2000 to 2012: 13 flats | 62% (37–85) | **86%** (64–100) |
| Built 2013 or later: 27 flats | All 27 looked modern | |

So age is a fair guess for newer buildings and a bad one for older ones, which is where the renovated bargains are. The rule now:

- **An advert with a photo of the inside is judged by its photos**, on every site Matchi opens. That was 68 of 87 flats.
- **Without one**, a building from 2013 on counts as probably modern. An older one stays near 0.5 with a wide spread. It is never marked down as if we had seen it. The row says "No photo of the inside", and the drafted question asks for some.
- A tag the site states, such as "renovated", "designer" or "exposed concrete", counts as one weak reading of the matching word: "R-Store lists it as exposed concrete".
- **On closed sites, the photos on the person's screen are judged**, after one click on the extension's icon (2.8). It works as well as having the files: 96% for photos 240 pixels wide or more, 94% at 160, 92% at 100. Until that click, such a home follows the rule for adverts without a photo, and the person sees the site's own photos beside Matchi's rank. If the same flat is also on an open site (2.8, step 5), its photos come from there.

**"Cool" has to be shown, not described.** I sorted 32 of the modern flats into "has character" (concrete, an accent wall, track lights, black frames, a loft) and "plain new box". Word scores ordered pairs right 59% of the time, no better than chance. Teaching the same twelve numbers by example worked. Every pair below was judged by a score that had seen neither flat.

| How "has character" was learned (_real_, one rater: me) | Character ahead of plain |
| --- | --- |
| From words | 59% (41–75) |
| From 2, 4 or 8 marked flats of each kind | 63%, 73%, 78% |
| From all the other flats | **82%** (68–93) |
| The same, with the marks shuffled | 49% |

It is not just recognising the site (85% within one site) or the building's brand (82% with that brand left out), and the age and size of the building don't explain it. Taught on one site and tested on the other, it scored 70% and 88%. Part of it does go with price: in this sample the flats with character were usually the cheaper ones. Where they were the dearer ones it scored 73%, and among pairs within 15% of the same rent, 67%. So expect somewhere between 67% and 82%.

So a style word may be **taught by marked photos**. The maths is one ridge fit (`teachWord` in `taste.ts`), and the result is stored like any other word. In Wave 1 the owner marks 60 homes, which takes ten minutes. The marks teach "has character" and test it, always on homes the score has not seen. At 75% or better it counts, and "cool" in a request means `modern +, character +`. Below that, Matchi says "modern", never "cool", and task 3.4 tries a paid vision model on one numbered picture of twelve homes, at about ¥0.1 to ¥0.3 a picture.

"Cool" is also personal. Eight flats a person likes and eight they don't already carry most of the signal, and learning from those is what the tap model above does from Wave 3. Tags a site states, and sites that choose homes for their design (R-Store, goodroom), help until there are taps.

Proving a home at its owner's site brings its photo numbers too. That matters: in the live look, the house with the shortest commute turned out to be a dated wooden building, and only its owner's photos showed it.

**The memo** lists the stated words first, then the words that best match `w` relative to its uncertainty: "Leaning towards: warm wood, indirect light. Away from: glossy white." Each chip can be removed or flipped, which writes a `style_word` item as a `tap` and re-ranks. It cannot drift from the ranking, because it is computed from it.

**Which question.** Every candidate question is valued in yen by the existing method: reweight the particles by each possible answer and see how much better the best choice becomes.

- **Two homes** from the top six.
- **Two lounge photos**, taken from shortlisted houses, or the closest openly licensed reference photos where a house's own cannot be shown, using `σ(w_i · (z_a − z_b))`. With no stated words and fewer than three taps, ask for words first, with the 12-photo grid as the alternative.
- **Time against money**, as today.
- **Stay length**, valued over 3, 6, 12 and 24 months: how much is lost by choosing now without knowing.

If nothing is worth 0.1% of budget, Matchi does not ask.

### 3.6 Trust scores

**Condition** (0–1): starts from year built and renovated, updated by a small logistic model on the photo numbers, trained on 300 hand labels. No information means 0.5 and wide. The paid vision model is used only if that model disagrees with the hand labels too often.

**Expected rent.** The repository's rent model starts at 18 m² apartments, so it must not price a 7 m² share-house room (_read_). Instead fit nightly, on our own rooms: `log M = locality rent level + size + home type + own facilities + operator effect`, by ridge regression. It is off below 200 rooms.

**Bait risk** = `σ(−3 + 2.0·cheap + 0.5·posted by several agencies + 1.0·stale + 1.5·photos reused elsewhere + 1.0·no exact address or floor − 1.5·operator lists its own rooms)`. `cheap` is how many spreads (0–2) the rent sits below expected. Several agencies on one flat is normal: 16 of the 130 CHINTAI flats had two or more. An advert over 10% cheaper than the others for the same flat counts as `stale`, because the likeliest reason is that it is out of date. _Weights are guesses_, refitted against live checks after 200 flagged rooms. "Below the usual rent" appears only after a check passed within 6 hours.

**Duplicates.** `sameHome` asks for the same building (within 50 m, or the same name and station) plus two of: same room number, same size and rent, two shared photo hashes. The owner's own listing wins; others point to it through `duplicate_of`. This is also how a portal's lead is proven (2.8).

**Names decide first.** Tidy both: full-width to normal letters, every long dash to one kind, no spaces, no reading in brackets. If both adverts give a name and the names still differ, they are two homes, however well the rest matches. I met such a pair: same ward, size, floor, year, total rent and a shared station, in two buildings. The exception is one building spelled two ways on the same site, which needs the same room number, size, floor and address block. Housecom hides some room numbers (＊＊＊号室), and lists a room once for each of its shops.

On R-Store and CHINTAI, building names are often hidden. There, a match is the same ward, room number, size to 0.05 m² and building year within one. All seven R-Store matches also agreed on monthly fee and building age. The rent may differ, and that difference is the point.

### 3.7 Explaining a pick

The engine returns this; the chat model only phrases it. Each term is compared with the middle candidate of the 200.

- **Strongest reason:** the largest positive term.
- **Clearest compromise:** the most negative term, or the biggest thing the runner-up does better.
- **Unknown:** every unknown fee, no kitchen or lounge photo, unchecked availability, assumed stay length.

**Grounding additions**

- Figures are scoped by `home_id` as they are by `area_id`, so two homes in one area cannot swap figures.
- New checked units: m², months, building age, and "checked N minutes/hours ago".
- Home names are checked like area names.
- A style or condition word in a sentence about a home passes only if that home's tool result lists the word in `looks` with photo ids. The page renders those as links to the photos.

### 3.8 Getting better with every person

The first draft started every new person from the same hand-set guesses, for ever. The repository already has the cure for areas: `scripts/src/fit-priors` learns better starting assumptions from sessions whose owners agreed to share their outcome. Homes join it.

| What is learned | From | When it starts |
| --- | --- | --- |
| Opening rate per operator, fee defaults, expected rent | Listings alone | After 60 days, or 200 rooms |
| Typical yen value of looks, size, own bathroom, condition | Consenting people's choices, given everything they were shown | After 500 sessions, the existing threshold. Until then the hand-set guesses stay |
| Which style words people really use | Logged phrases with no match | From the first day |

**The strongest signal is what happened next.** Thirty days after someone saves, watches or asks about a home, Matchi asks one question: "Did you take one of these?" The answer goes in the existing `final_pick`.

A learned set of assumptions goes live only if it predicts held-out choices better than the current one. It is a versioned file, so going back is one setting. This helps nobody until there are users; the point is to **record what was shown from the first day**, because that cannot be recovered later.

### 3.9 Where each problem is answered

| # | Problem | Answer |
| --- | --- | --- |
| 1 | Replay after a listing goes | Numbers stored in the evidence, 3.2 |
| 2 | Flicker between turns | Noise keyed by room id, 3.3 |
| 3 | Rent means something different | New noise table, 3.3 |
| 4 | Walk and commute counted twice | Home values replace the area's, 3.1 |
| 5 | Diluted chance | Houses, and "within ¥X of your best", 3.4 |
| 6 | House with no price | Priced from its own history and offered as something to watch, 3.4 |
| 7 | Taste scale | Position within a frozen reference set, 3.5 |
| 8 | Late scores | Polling and an explicit re-rank, 2.5 |
| 9 | Text-only client | The model accepts images; a separate small gateway, 1 and 2.2 |
| 10 | pgvector in three places | Not needed anywhere, D3 |

**Others found while checking**

11. Room size was missing from the utility.
12. A deposit is not a cost.
13. Numbers in listing text would pass grounding (2.3).
14. Adding preferences would have shifted every existing session's random draws (3.1).
15. The API sets no region in `api/vercel.json`. If Vercel's project setting is also unset, functions default to the US while the database is in Singapore. Wave 0 sets `sin1`.
16. The API caches 64 sessions, each with a 15 MB area matrix or two. That can pass 1.9 GB before homes add 6 MB each. Wave 0 lowers it to 24.
17. A ¥65,000 share-house budget makes nearly every _area_ look unaffordable, because area rent assumes a 1K flat. In homes mode the area shortlist is not computed or shown.
18. An older API version cannot read sessions containing new evidence types. Wave 0's reading code must be deployed before anything writes them.

---

## 4. Arithmetic

**Design load:** 20,000 houses, 100,000 rooms, 10,000 accounts, 200 turns in flight. There are about [5,943 share houses in Japan, 60–70% in Tokyo](https://www.zenchin.com/news/content-5500.php), so roughly 3,900. The rest of 20,000 is room for apartments. The load is generous and I kept it, because it costs nothing extra to support.

### What is really there

From 43 of Oakhouse's 176 share-house pages, and all 48 pages sampled for the Tokyo rows (_real_, Dec 25, 2026):

| | Count |
| --- | --- |
| Rooms in the 33 houses with a room table | 808 |
| Full | 84% |
| Free now, including rooms with an old date | 9% |
| Opening on a stated future date | 7% (between 1 and 100 days ahead) |
| Houses with nothing free or scheduled | 8 of 33 |
| Tokyo rooms at or under ¥75,000 a month, free or opening | 22 in 34 houses, so **about 80 across Oakhouse's Tokyo** |

The interval for "free or opening" is 10% to 23%, since whole houses vary. After commute, house rules and dates, one person may be choosing between ten and thirty rooms from this operator. **More operators, and catching openings, will improve the top 3 more than any change to the ranking formula.** Flats are the opposite: plenty of supply, and few that fit. Of 58 newer two-bedroom flats within budget, 12 gave each person a door, and 7 of those had bedrooms of 4 tatami or more. When fewer than 300 rooms pass the filters, all of them are ranked and the candidate step is skipped.

### Size

| Item | Sum | Result |
| --- | --- | --- |
| Rooms and houses in Postgres | Measured with trimmed tables at full count | 22 MB; allow 100 MB with fees and text |
| Photo embeddings | 20,000 × 15 × 768 × 2 bytes | 460 MB |
| Changes | 100,000 rooms × ~12 a year × 60 bytes | 72 MB a year |
| Same, if stored every crawl | 100,000 × 4 × 365 × 60 bytes | 8.8 GB a year. Rejected |
| Inventory in an API instance | 100,000 × 12 × 4 + 20,000 × 26 × 4 bytes | 7 MB, shared by all sessions |
| Ranking per session | 4,000 × 200 × 4 bytes × 2 | 6.4 MB |

### Time outside the model, per home-search turn

| Step | Basis | Budget |
| --- | --- | --- |
| Load and rebuild the session | 66 ms measured; 0 when cached | 100 ms |
| Inventory delta | 1 ms measured, plus network | 10 ms |
| Commute per house, new destination only | Existing search plus 60,000 additions | 30 ms |
| Filter and score 65 beliefs | 0.5 ms each measured, plus selecting the top | 60 ms |
| Rank 200 × 4,000 and noise | 38 ms measured | 60 ms |
| Value of questions | 29 ms measured for 62 answers, plus likelihoods | 80 ms |
| Taste fit, explanations, cards | 1 ms measured, plus queries | 40 ms |
| **Total, warm** | | **380 ms; fail the wave above 500 ms at p95** |
| Cold inventory load | 110 ms measured locally | Under 1 s, started when the page opens |

Use a bounded top-60 selection. A full sort of 20,000 took about 4 ms per belief in the prototype and would use up the budget by itself.

**200 turns in flight.** A turn lasts about 8 s, mostly waiting on the model, so that is 25 turns a second. At about 0.6 s of processor time each (two or three rankings), it needs about 15 cores, spread by Vercel. Nothing here is shared between instances except Postgres, which sees about 10 short queries per turn, or 250 a second. This must use the pooled address.

### Worker

- **Photos:** 31 ms each on the owner's Mac (_real_), so 300,000 would take under three hours, once. A closer look at 24 homes is at most 72 photos: 7 seconds even without a graphics chip.
- **Pages for one search:** up to 30 list pages and 8 to 12 homes' own pages per flat site. At 200 pages a day per site, that is about five new searches a day, which suits one owner and a small trial. More people need the site's agreement, and rule 4 in 2.6 asks for that anyway.
- **Checks:** one request every 3 s per source is 28,800 a day, enough to see a 4,000-room operator several times daily.
- **One full pass of Oakhouse:** 176 share houses at 3 s is 9 minutes; its 1,113 apartments take 56 more. Share houses are read several times a day, apartments once.
- **Memory:** Chromium and the embedding model together fit in 2 GB (_guess_; measure in Wave 2). Chromium starts only for sources that need it.

### Money

At an assumed ¥155 to the dollar.

| Item | Sum | Cost |
| --- | --- | --- |
| Fixed, once people pay | Fly $17 + Neon $19 + Resend $20 + [Vercel Pro](https://vercel.com/docs/plans/pro-plan) $20 for one seat, which includes $20 of usage | About ¥11,800 a month |
| Photo style and words, once | Runs on the Mac | ¥0 |
| A chat turn | ~21,000 tokens at $0.30 per million, before caching | About ¥1 |
| Open wishes, once they pass their test | At most two image requests a search | About ¥0.3 a search |
| Opening and reading pages, all five doors | Our own code; a full look uses 0.16 of 360 free GB-hours (2.5) | ¥0 |
| Reading a floor plan, when each person needs a door | One image request a flat, at most twelve a search | About ¥0.1 each |
| Reading a screenshot | One image request | About ¥0.1 |
| **Active paid member** | 60 turns, 20 searches, alerts | **About ¥75 a month** |
| Payment fee | 4.3% | ¥64 on ¥1,480 |

Model cost is not the constraint. **Permission to use listings is, followed by the number of picks people will give.** The design spends its effort there.

### Spending by stage

The table above is the full-size cost. This is the order in which any of it starts.

| | Building and testing | Private trial | People paying |
| --- | --- | --- | --- |
| Database | Local Postgres, ¥0 | [Neon free](https://neon.com/pricing): 1 GB, 100 compute hours a month | Neon paid, about $19 |
| Worker | Runs on the owner's Mac, ¥0 | Same Mac, in short runs every 30 minutes, so Neon can sleep | Fly, about $17 |
| Photo style and labels | SigLIP 2 on the Mac, ¥0 | Same | Same |
| Chat model | Scripted replies for tests. Real model for the rest and for floor plans, **capped at ¥500 for the whole build** (about 500 turns) | About ¥1 a turn | About ¥1 a turn |
| Live looks and pages read by the extension | The owner's Mac and browser, ¥0 | Vercel's free allowance, ¥0 | Same allowance, then billed as memory; Wave 8's cost report measures it |
| Email | Local inbox | [Resend free](https://resend.com/pricing): 3,000 a month, 100 a day | $20 when outgrown |
| Hosting | localhost | Existing Vercel projects | Vercel Pro, $20. Its free plan is only for [personal or non-commercial use](https://vercel.com/legal/terms) |
| **Total** | **¥0, plus at most ¥500 of chat** | **About ¥1 a turn, plus a domain** | Paid from subscriptions |

How this stays free without weakening the result:

1. **Recommending costs nothing.** Filtering, ranking, taste, explanations and choosing the next question are arithmetic in our own code. Tapping a photo, rejecting a home or removing a taste chip never calls a paid model.
2. **SigLIP 2 scores photos against words for free.** On real photos it separated modern from dated rooms 94% and 96% of the time in two tests, so no paid labelling is planned.
3. **Each photo is processed once**, and only when it is new.
4. **Pages are read by our own code**, and a page the person opens is read inside their own browser. A paid model is used only for pictures it has to read: screenshots, floor plans, and wishes no advert states.
5. **Showing more homes is free.** The full list, sorting and filtering are arithmetic on homes already in memory.
6. **No local chat model.** I had planned one for everyday work. On this Mac, Ollama 0.33.3 returned nonsense from two installed models on the graphics chip, and the one I ran on the processor failed to read a listing page. Do not rely on it.
7. **Hard stops.** Each paid service has a monthly limit in configuration. At the limit that feature switches off and ranking carries on.

What the free setup gives up: the Mac must be awake. When it is not, homes show "Last seen" with their time and can't be picks after 24 hours. Live looks and checks someone is waiting for run in the API, so they still work. Scheduled reading and alerts wait for the Mac's next run, up to 30 minutes. The worker is not run on GitHub Actions, because [GitHub's terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features) rule out activity unrelated to building, testing or releasing the project.

---

## 5. Waves

Rules for every wave: tasks run in parallel unless a task says otherwise; no file has two owners in a wave; the wave's shared types are committed first. Where a new route needs registering, the task that owns `application.ts` registers it, from a stub agreed at the start. The worker loads every file in `worker/src/jobs/`, so adding a job never edits a shared list. **No code, prompt, weight or public test may refer to one person's request**; anything a request needs is expressed through the shapes in 2.4 or not at all. New web files live in `web/app/agent/`, shown below as `W/`.

**Local database for every command:** `DATABASE_URL=postgresql://tokyo:tokyo@localhost:5432/tokyo`.

### Wave 0 · Contracts and a clean baseline

Run in order; the ranking maths is the orchestrator's own work.

| Task | Files |
| --- | --- |
| **0.1 Record the baseline.** Save the output of `pnpm typecheck`, `lint`, `test`, `eval:sim --check-baseline` | `docs/homes-build-log.md` |
| **0.2 Contracts** from 2.4 | `shared/src/contracts/{fees,facts,homes,hunt,index}.ts`, `shared/src/engine/contract/{parameters,profile,evidence,session,internals,home}.ts`, `shared/src/engine/types.ts`, `shared/src/index.ts`, `W/lib/types.ts`, `W/lib/evidence.ts` |
| **0.3 New preferences and evidence in the engine**, 3.1 and 3.2 | `shared/src/engine/{prior,rejuvenate,belief-summary,evidence,evidence-kernels,index}.ts` |
| **0.4 Schema** | `db/migrations/0053_homes_inventory.sql` |
| **0.5 Flags, region, cache size, script names for all waves** | `api/src/config.ts`, `api/vercel.json`, `api/src/agent/session-store-pg.ts`, `.env.example`, `package.json` |

**Done when:** all four baseline commands pass; `eval:sim --synthetic` prints exactly the same regret and ECE digits as before 0.3; `pnpm db:migrate` applies 0053 on Postgres 17 locally and 16 in CI.

### Wave 1 · Real homes, judged by a real person

The first wave ends with real rooms from two owners' sites, real flats from the open sites, pages read by the extension on the closed ones, twelve invented people served by the same code, and the owner's verdict. Everything runs by hand from the command line and the local site; there is no queue yet.

| Task | Reuse | Files |
| --- | --- | --- |
| **1.1 Home ranking**, 3.1–3.5: every home that fits in one order, wishes, groups of any kind, stated style words. Test 5 | `expectedUtility`, `bestExpectedUtility`, `winProbability`, `keySeed`, `saturate`, `travelHours`, `distinguishingParam` | `shared/src/engine/homes/{inventory,party,wishes,utility,noise,candidates,taste,recommend,list,questions,explain,index}.ts`, `shared/src/engine/homes/homes.test.ts`, `shared/src/engine/{index,utility}.ts` |
| **1.2 Stay cost.** Test 1 | — | `shared/src/domain/stay-cost.ts`, `shared/src/domain/stay-cost.test.ts` |
| **1.3 Inventory, commute, cards** | `localityCommute`, `rowsOf`, `memoizedSamples` pattern | `api/src/homes/{inventory-store,commute,cards,view,taste-space}.ts` |
| **1.4 Tools, prompt, grounding, routes.** Test 7 | `ToolDef`, `runHarnessRecommend`, `collectNumbers` | `api/src/agent/{tool-homes,tool-format-homes,tools,tool-phase,tool-types,tool-profile,profile,state-view,prompt,grounding,figures,loop,agent-runtime,evidence-subject,grounding-homes.test}.ts`, `api/src/routes/{agent,agent-homes}.ts`, `api/src/application.ts` |
| **1.5 Sample homes** for tests and CI: 1,000 homes of every kind on real localities, whose rents follow size, year, walk and commute about as closely as real ones do (about half explained), with hand-set `fee_priors` | `assertLocalDatabaseUrl`, `createRng` | `scripts/src/homes/seed-sample.ts`, `scripts/src/homes/sample/` |
| **1.6 Cards, the list and the pane**, section 7 | `Sheet`, `ui.ts`, `useToasts`, `ShortlistMap` geometry | `W/components/homes/{HomeCard,HomeRow,HomeList,ListControls,HomeSheet,HomePhotos,FeeTable,HomeQuestion,HomesNotice,WaitingList}.tsx`, `W/components/{Chat,ShortlistPane,QuestionTurn}.tsx`, `W/lib/{homes,useHomes,client,agentState,useAgent,useChatTurn}.ts`, `W/page.tsx`, `web/app/globals.css`, `web/e2e/homes.spec.ts` |
| **1.7 Home simulation, crowd check and recall**, 6.2. Test 6 | `users.ts`, `calibration.ts`, `baseline.ts` | `scripts/src/eval/homes/{simulate,users,crowd,recall,baseline,bench,candidates.test}.ts`, `scripts/src/eval/homes/baseline.json` |
| **1.8 Where to look, and the person's door**, 2.8: wards from destinations, places or neither; one link per closed site; paste as the fallback; the agent message. 1.4 registers its routes and 1.6 places its panel | `station_travel_times`, `station_groups.ward_code` | `shared/src/homes/{wards,agent-message}.ts`, `shared/src/homes/sites/{suumo,homes-co-jp,gaijinpot,ur}.ts`, `api/src/homes/{doors,member-homes}.ts`, `W/components/homes/{Doors,PastePage}.tsx`, `W/components/Composer.tsx`, `W/lib/readPaste.ts` |
| **1.9 Opening and saving pages**: the worker package, the one polite opener, expiry, tying together adverts for one room, and two commands run by hand: `pnpm worker:once`, and `pnpm hunt --brief <file>`, which runs all of 2.8 including reading order and the closer look | `databaseSslFor`, `lib/http.ts` ideas | `worker/{package.json,tsconfig.json,tsconfig.build.json}`, `extension/{package.json,tsconfig.json}`, `worker/src/{once,hunt,db}.ts`, `shared/src/server/{open-page,robots,from-html,save-homes,live-look,index}.ts`, `shared/src/homes/same-home.ts`, `shared/package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `vitest.config.ts` |
| **1.10 Photo numbers** for every home that gets a closer look, 3.5: room filter, embeddings, word scores, first style space, the year only where there is no photo. Also the page where the owner marks 60 homes, which teaches and tests "has character" | `teachWord` from 1.1 | `worker/src/understand/{embed,photo-filter,words,style-space,house-style}.ts`, `worker/src/understand/phrases.json`, `scripts/src/eval/homes/{marks.ts,marks.html}` |
| **1.12 The general reader and its checks**, 2.9, with `eval:reader` | The method in 2.9 | `shared/src/homes/reader/{tree,fields,rooms,checks,index}.ts`, `shared/src/homes/index.ts`, `shared/src/index.ts`, `scripts/src/eval/homes/reader.ts` |
| **1.13 Eight sites**: Oakhouse (houses and apartments), COURI, Able, Housecom, goodroom, and, for the owner's testing only, Tokyo Sharehouse, CHINTAI and R-Store. Each maps its own filters to our facts. Test 2 | 1.9 and 1.12 | `shared/src/homes/sites/{index,oakhouse,couri,able,housecom,goodroom,tokyo-sharehouse,chintai,r-store,sites.test}.ts`, `shared/src/homes/sites/fixtures/`, `docs/source-terms.md` |
| **1.14 Pictures a model reads**: the small gateway for image requests; floor plans (2.10), checked on 40 of Able's plans labelled by eye before the model sees them | 1.9 | `shared/src/server/{model-gateway,read-plan}.ts`, `scripts/src/eval/homes/plans.ts` |
| **1.15 The browser extension**, 2.8: reads the page a person opened, sends facts to the open Matchi tab, shows ranks on the site's page | 1.12's reader. A 40-line test version worked | `extension/{manifest.json,build.mjs,README.md}`, `extension/src/{site,matchi,background}.ts`, `W/lib/useExtension.ts` |
| **1.16 Twelve strangers**, 6.2: the public test requests, the maker of fresh ones, the automatic checks, and a check that nothing private is in a tracked file | `data/private/` | `scripts/src/eval/homes/{requests,make-requests,request-checks}.ts`, `scripts/src/eval/homes/requests.json`, `scripts/src/homes/check-private.ts` |
| **1.11 The ten briefs**: runs each one, shows the three picks and the first twenty with source links, records "would inquire" or why not, and how far down the first yes was | `eval/personas/rate.html` | `scripts/src/eval/homes/{golden,golden.html}`, `.gitignore` |

**Order.** Start with 1.1, 1.2, 1.5, 1.8, 1.9 and 1.12. 1.9 lands its package files first, because 1.10 and 1.12 need them. 1.13 and 1.15 follow 1.9 and 1.12. 1.14 follows 1.9, which exports it from a stub. 1.16 starts against sample homes and moves to real ones after 1.13. The marking page in 1.10 also needs real homes, so ask the owner for the 60 marks once 1.13 lands. 1.11 comes last. 1.4 and 1.6 build against Wave 0 types and a fixture until 1.1 lands. Homes are placed by stated station and walk until 2.3 adds addresses.

**The repository is public.** Every fixture is a hand-written copy of a page's structure with invented content. Real saved pages, the owner's briefs and their verdicts live under `data/private/`, which git already ignores (`data/*`).

**Before 1.13 fetches anything:** read the terms of Oakhouse, COURI, Able, Housecom and goodroom in full. If one bans this use, take the next in 2.6.

**Done when:**

- "Private room in a share house, under ¥75k, near Shibuya, modern, not dated, for 8 months" returns **real** rooms: three picks with stay cost, unknown fees, opening date, a reason and a link, then every other room that fits, ranked. "Not dated" visibly changes the order. Repeating it gives the same order.
- "Has character" is taught from the owner's marks and its score on unseen homes is in the log. If the marks haven't arrived, it stays off.
- All twelve strangers pass their automatic checks, and so does a fresh set whose seed is the wave's last commit.
- The invented crowd pays 85–97% of its budget on average.
- People who need their own doors get only houses with enough rooms, or flats with a door each, with every commute and the number left out for a walk-through bedroom.
- A flat advertised twice appears once, on its best terms. 50 real rooms are hand-checked with every money field right.
- With the extension loaded, opening a results page on SUUMO or GaijinPot from Matchi's link puts its homes in the ranking with nothing copied, and the ranks show on that page. The owner tries this one, because the builder never opens those sites. Until then it is checked on saved pages and a local stand-in.
- On the owner's Mac, cards show photos loaded from the listing's site. With `CARD_PHOTOS=off` there are none.
- Homes from owner-only sites are gone after 24 hours, and the answer states what was compared and what was not.
- `pnpm bench:homes` meets the 500 ms budget at 20,000 houses, and the next page of the list takes under 100 ms.

**Gate: the owner's ten briefs.** They must cover at least six different kinds of request; the one already received counts as one. In at least 7 of 10, the top 3 holds a home they would inquire about, after at most two quick reactions. In at least 9 of 10, the first twenty do on the first answer. Also record the top 3 before any reaction: the simulation says to expect about half. Where the owner has already found a home by hand, the answer must include it or one they prefer. If the gate is missed, record the reason for each miss as _not enough homes_, _wrong order_ or _wrong facts_, and fix the most common one before starting Wave 3, **as long as the fix does not make the twelve strangers worse**. If the verdicts have not arrived, carry on and put "not yet judged by a person" at the top of the build log.

### Wave 2 · The hunt

| Task | Reuse | Files |
| --- | --- | --- |
| **2.1 Always on**: queue, schedule, `--once` mode for the Mac, health check, Docker image | — | `worker/{package.json,Dockerfile,fly.toml}`, `worker/src/{main,queue,schedule}.ts`, `pnpm-lock.yaml`, `.github/workflows/ci.yml` |
| **2.2 Crawling and the controlled sources**: jobs, change rows, sample site, feed format, reader health. Where a sitemap gives change dates (R-Store's does; Oakhouse's and BeGood's do not), read only what changed | — | `worker/src/{changed,feed}.ts`, `shared/src/server/save-homes.ts`, `shared/src/homes/sites/sample-site.ts`, `worker/src/jobs/{crawl-source,fetch-house,understand-house,read-health}.ts`, `worker/sample-site/`, `docs/listing-feed-format.md`, `scripts/src/eval/homes/extract.ts` |
| **2.3 Address to locality** | `aliasKey`, `locality_town_codes`, `import-run.ts` | `db/migrations/0054_address_points.sql`, `scripts/src/import-address-points.ts`, `worker/src/geocode.ts` |
| **2.4 Four more owners**, each after its terms check: BeGood, Social Apartment, Come on UP, april moon. Take Modern Living Tokyo, then Tulip, if one refuses | The general reader | `shared/src/homes/sites/{index,begood,social-apartment,come-on-up,april-moon,sites.test}.ts`, `shared/src/homes/sites/fixtures/`, `docs/source-terms.md` |
| **2.5 Live looks, closer looks, checks and late updates**, 2.5 and 2.8: the `look` route, progress, **Read more**, "Was it still there?", the coverage line | — | `shared/src/server/live-look.ts`, `worker/src/jobs/{check-room,live-look,look-closer}.ts`, `api/src/homes/{look,updates,doors}.ts`, `api/src/agent/{tool-homes,tool-format-homes}.ts`, `api/src/routes/agent-homes.ts`, `W/lib/{useHomeUpdates,useHomes,client}.ts`, `W/components/homes/{HomeCard,Doors}.tsx` |
| **2.6 Watch and alert**, without an account. Test 10 | `useToasts` | `db/migrations/0055_watches.sql`, `api/src/homes/watches.ts`, `api/src/routes/{watches,agent-retention}.ts`, `api/src/agent/session-store-pg.ts`, `api/src/application.ts`, `worker/src/jobs/{room-opened,send-notification}.ts`, `worker/src/notify/{push,templates,notify.test}.ts`, `web/public/{sw.js,manifest.webmanifest}`, `web/app/layout.tsx`, `W/components/homes/{WatchButton,WaitingList}.tsx` |
| **2.7 Photos on the screen, and pages from a phone**, 2.8: the extension's look at photos after a click; an iPhone Shortcut, Android share, a screenshot. Runs after 2.5, which registers its routes from a stub | 1.10, 1.15 | `extension/manifest.json`, `extension/src/{site,matchi,background}.ts`, `W/lib/useExtension.ts`, `worker/src/jobs/look-at-screen.ts`, `web/app/add/`, `shared/src/server/{model-gateway,index}.ts`, `api/src/homes/{member-homes,read-listing}.ts`, `W/components/homes/{PastePage,AddListing}.tsx` |
| **2.8 Prove it at the source**, 2.8: match a portal's home to its owner's page, look up a flat's other adverts, including flats brought from closed sites, count unknown operators, the gate and its words on each row. Test 8 | 2.4's sites | `shared/src/homes/{same-home,index}.ts`, `shared/src/server/prove-home.ts`, `worker/src/jobs/prove-home.ts`, `shared/src/engine/homes/{recommend,gate.test}.ts`, `W/components/homes/HomeRow.tsx` |
| **2.9 Wishes no advert states**, 2.8 step 6: one model call for up to twelve homes, tested on 40 home-and-wish pairs marked by hand. Until it is right on at least 85%, it only feeds the drafted question. 2.7 exports it | 1.14's gateway | `shared/src/server/check-wishes.ts`, `worker/src/jobs/check-wishes.ts`, `scripts/src/eval/homes/wishes.ts`, `W/components/homes/WishNotes.tsx` |

**The standing hunt.** A watch is either one house or "anything that would enter my top 3". For door 2 sites the worker looks once a day, and only while the watch is active. When a crawl finds a room newly open, or newly given an opening date, the job re-ranks each watcher's saved session with that room included. It alerts only if the room passes their filters and would enter the top 3, or if they watch that house. At most three alerts a day per person.

**Sending once.** The change row and the `room_opened` job commit together. The job inserts a `notifications` row whose unique key includes the opening time, then sends. A repeat finds the row and stops.

**Watching keeps the conversation.** Sessions are deleted after 7 days today. One with an active watch is kept until the watch ends, or 60 days pass without a visit.

Geocoding falls back in order: block, town, then the stated station and walk. The precision is shown on the card.

**Done when:** closing a room on the sample site makes an open page show "Just closed" within 15 s and offer the next home; opening one sends exactly one push in a desktop browser, and replaying the job sends nothing; killing the worker mid-crawl and restarting loses nothing; corrupting a figure on the sample page drops that row and pauses the source at the limit; at least five owners' sites are live locally with 50 rooms checked each, and the log shows the time each took; a live look streams homes in while the page is open and stops when it closes; a portal's room is matched to its owner's page and takes the owner's price and rules; a share house known only from a portal is in the list but never a pick; a flat from a closed site is matched to its advert on an open one when there is one; a SUUMO screenshot becomes a ranked home after one confirmation; one click on a stand-in for a closed site gives its home a photo score and leaves no crop in the database; an open wish gets a yes, no or unclear with its reason; the twelve strangers and a fresh set pass; the ten briefs are judged again.

### Wave 3 · Taste, and learning from every choice

| Task | Files |
| --- | --- |
| **3.1 Taste from taps**, 3.5. Extends test 5 with style evidence | `shared/src/engine/homes/{taste,utility,candidates,questions,recommend,index}.ts`, `shared/src/engine/homes/homes.test.ts`, `shared/src/engine/{index,evidence}.ts` |
| **3.2 API**: vectors for photo picks, uploads | `api/src/homes/{taste-space,uploads,view}.ts`, `api/src/agent/{tool-homes,tool-format-homes,prompt}.ts`, `api/src/routes/{agent-homes,taste}.ts`, `api/src/application.ts`, `worker/src/jobs/embed-upload.ts` |
| **3.3 Style grid, photo pair, memo, upload.** Reference photos from [Open Images](https://storage.googleapis.com/openimages/web/factsfigures_v7.html), each licence checked and credited. Use its training set; the validation set has only 18 suitable rooms (_real_) | `W/components/homes/{StyleGrid,PhotoPair,TasteMemo,HomeQuestion}.tsx`, `W/components/Composer.tsx`, `W/lib/{useHomes,client,resizeImage}.ts`, `web/e2e/homes.spec.ts`, `scripts/src/homes/reference-photos.ts` |
| **3.4 Evals**: held-out pairs, `K`, `g` and `τ`, word checks, embedding comparison, stop-rule tuning, more words taught by marks; and, only if "has character" failed on the owner's marks, the paid vision model (3.5) | `scripts/src/eval/homes/{simulate,users,pairs,words,bakeoff,tune-stop}.ts`, `scripts/src/eval/homes/pairs.html` |
| **3.5 Learning from everyone**, 3.8: record what was shown and chosen, fit the home weights, ask "Did you take one of these?" | `scripts/src/fit-priors.ts`, `scripts/src/fit-priors/{em,sessions}.ts`, `shared/src/engine/{fit,priors}.ts`, `shared/src/contracts/outcome.ts`, `api/src/routes/agent-outcome.ts`, `W/components/ShareOutcome.tsx` |

`taste_uploads` needs accounts, so 3.2 keeps an upload's style numbers in the session's evidence and stores no image until Wave 4.

**Done when:** removing a chip changes the order and putting it back restores it; the home simulation beats the Wave 1 baseline; taps improve on words alone for people whose taste the words miss, without hurting those whose taste the words capture; `fit-priors` recovers known home weights from 500 simulated sessions; the log says plainly if the owner's pairs are still missing.

### Wave 4 · Accounts, memory and access

| Task | Files |
| --- | --- |
| **4.1 Sign-in, schema, mail sender** | `db/migrations/0056_accounts.sql`, `api/src/auth/{auth,current-account}.ts`, `shared/src/server/{mailer,index}.ts`, `api/package.json`, `pnpm-lock.yaml`, `api/src/{config,application}.ts` |
| **4.2 Ownership, claiming, conversation list, export, delete.** Tests 3 and 12 | `api/src/agent/{session,session-store-pg,session-guard}.ts`, `api/src/routes/lib/direct-session.ts`, `api/src/routes/{agent,agent-direct,agent-homes,agent-outcome,agent-events,agent-retention,watches,me}.ts`, `api/src/routes/ownership.test.ts`, `api/src/test-support/memory-session-store.ts` |
| **4.3 Memory** | `api/src/agent/memories.ts`, `api/src/routes/memories.ts` |
| **4.4 Entitlements, quotas, ledger, stored uploads.** Test 4 | `api/src/homes/{entitlements,uploads}.ts`, `api/src/agent/{usage,turn,tools,prompt}.ts`, `api/src/routes/taste.ts`, `api/src/agent/entitlements.test.ts`, `worker/src/ledger.ts` |
| **4.5 Web**: sign-in, account, conversations, What Matchi remembers | `web/app/{sign-in,account}/`, `web/lib/{api,account}.ts`, `W/components/{AgentHeader,AgentOverlays}.tsx`, `W/components/account/`, `W/lib/{useSession,storage}.ts` |

4.1 lands first. 4.2 calls `memories.ts` through an interface fixed at the start of the wave.

**Done when:** a conversation started anonymously survives sign-in and opens on a second browser; a session with `updated_at` set 30 days back survives cleanup; a second account gets 404 on all of it; deleting the account leaves no row carrying its id.

### Wave 5 · Precision, coverage and trust

| Task | Files |
| --- | --- |
| **5.1 From six owners to twenty**, chosen from `source_candidates` by how often each turns up in people's results: terms check, sample page, small fix if needed, 50 rooms checked, time logged. Also Apartment Japan as a live look for stays under six months, and Mitsui, Century 21, 東京R不動産 and Town Housing for flats, each only if its full terms allow. A nightly check opens a repair issue when a reader fails | `shared/src/homes/sites/<source>.ts`, `shared/src/homes/sites/{index,sites.test}.ts`, `shared/src/homes/sites/fixtures/`, `docs/source-terms.md`, `.github/workflows/nightly.yml` |
| **5.2 Bait risk, expected rent, duplicates, fee priors.** Test 8 | `worker/src/trust/{bait,expected-rent,dedupe,fee-priors}.ts`, `worker/src/schedule.ts`, `shared/src/engine/homes/{recommend,gate.test}.ts`, `scripts/src/homes/report.ts` |
| **5.3 Condition model and review page** | `worker/src/understand/condition.ts`, `scripts/src/eval/homes/{labels,labels.html}` |
| **5.4 Flyers**, shortlisted homes only | `worker/src/understand/flyer.ts`, `worker/src/jobs/read-flyer.ts` |
| **5.5 Near misses**: "¥4k more opens 12 homes", and for friends, two studios in one building, which needs no permission to share. In 7 of 19 Shinjuku buildings I looked at, two or more modern studios were free under ¥95,000, though every pair was under 18 m² (_real_) | `shared/src/engine/homes/relax.ts`, `api/src/agent/{tool-homes,tool-format-homes}.ts`, `W/components/homes/{HomesNotice,HomeList}.tsx` |
| **5.6 A reader sites can recognise**: a public page saying what Matchi's reader does, signed requests, and an application to Cloudflare's list | `shared/src/server/{identity,open-page}.ts`, `web/app/bot/page.tsx`, `web/app/.well-known/http-message-signatures-directory/route.ts`, `shared/package.json`, `pnpm-lock.yaml` |

**Being recognised.** Sites that block unknown readers can allow a known one. The page at `/bot` says who runs the reader, what it takes, how often, and how to stop it. Requests are signed with [Web Bot Auth](https://developers.cloudflare.com/bots/reference/bot-verification/web-bot-auth/). The operator must be a business, and approval is not guaranteed. It does not replace permission: it only stops an honest reader from looking like a dishonest one.

A flyer may fill an unknown fee. If it contradicts a listing, both are kept, the fee is shown as "listing and flyer disagree", and the higher value is used.

**Done when:** seeded bait listings never reach the top 3 unchecked; every live source has 50 hand-checked rooms right on every money field; the log lists each operator with its terms, rooms, openings per week and reader time; the ten briefs do better than at the end of Wave 2; and two weeks of real use start.

### Wave 6 · Email, drafts and saved homes

Alerts already work from Wave 2. This adds a channel that reaches people without a browser open, and the step after the alert.

| Task | Files |
| --- | --- |
| **6.1 Email alerts**, unsubscribe, preferences | `worker/src/notify/{email,templates,notify.test}.ts`, `worker/src/jobs/send-notification.ts`, `api/src/routes/notifications.ts`, `api/src/application.ts` |
| **6.2 Drafts and viewing checklist** | `api/src/homes/inquiry-draft.ts`, `api/src/agent/{tool-homes,tool-format-homes}.ts` |
| **6.3 Web** | `web/app/saved/`, `W/components/homes/{InquiryDraft,HomeSheet}.tsx`, `W/lib/client.ts` |
| **6.4 The mail door**, 2.8: a private address per account, read the sites' own new-listing emails. 6.1 registers its route | `api/src/routes/inbound-email.ts`, `api/src/homes/mail-door.ts`, `worker/src/jobs/read-alert-mail.ts` |

Email uses the notification row's id as Resend's idempotency key. That key lasts 24 hours, so retries stop before then.

**The mail door.** The address holds a long random token and stops working when the person says so. Only mail from the listing sites' own domains, with a passing DKIM signature, is read; anything else is dropped unread, apart from the one-time confirmation message a site sends at sign-up, which is shown to the person. The email goes through the same reader and checks, only facts and links are kept, and new homes join that person's hunt. I have not seen a SUUMO alert email yet, so the owner forwards one before this task starts.

The draft asks about every unknown fee, availability and viewing dates, in polite Japanese or English. The checklist names what the photos do not show. The member sends it from their own email. An alert opens straight onto the draft, because the first person to ask often gets the room.

**Done when:** opening a room on the sample site sends one email to a local inbox as well as the push; replaying the job sends nothing; the time from opening to alert is recorded; unsubscribe works without signing in; a sample alert email becomes ranked homes for its owner and for nobody else.

### Wave 7 · Sending and replies, built but off

| Task | Files |
| --- | --- |
| **7.1 Approve and send.** Test 11 | `db/migrations/0057_inquiries.sql`, `api/src/homes/{inquiries,legal-gate}.ts`, `api/src/routes/{inquiries,inquiries.test}.ts`, `api/src/application.ts`, `worker/src/jobs/send-inquiry.ts` |
| **7.2 Read replies into fees and viewing times** | `api/src/routes/inbound-email.ts`, `worker/src/jobs/read-reply.ts`, `worker/src/understand/reply.ts` |
| **7.3 Web** | `W/components/homes/{InquiryDraft,InquiryThread}.tsx`, `web/app/saved/`, `W/lib/client.ts` |

States: `draft → approved → sending → sent → replied`. Approval stores a hash of the exact text and recipient. Sending rechecks that hash, the flag and the legal record, so an edit needs a new approval. A reply can set a fee only with the sentence it came from, which the member sees.

**Two locks.** Sending, reply reading and billing each need an environment flag **and** a row in `legal_clearances` naming the opinion and date. Either missing means off.

**Done when:** the full round trip works against a local mail stand-in with both locks on, and every route refuses with either one off.

### Wave 8 · Paid tier and launch readiness

| Task | Files |
| --- | --- |
| **8.1 Billing.** Test 9 | `db/migrations/0058_billing.sql`, `api/src/billing/{stripe,webhook,webhook.test}.ts`, `api/src/routes/billing.ts`, `api/src/{application,config}.ts`, `api/package.json`, `pnpm-lock.yaml` |
| **8.2 Plans, billing, legal pages** | `web/app/{plans,legal}/`, `web/app/account/billing/`, `web/app/page.tsx`, `web/PRODUCT.md` |
| **8.3 Load, costs, runbook** | `scripts/src/homes/{load-test,cost-report}.ts`, `docs/homes-runbook.md`, `README.md`, `.env.example` |
| **8.4 Full journey and nightly home personas** | `web/e2e/homes.spec.ts`, `.github/workflows/{ci,nightly}.yml`, `scripts/src/eval/personas/{definitions,persona-checks}.ts` |

Webhooks: verify the signature on the raw body, insert `event_id` first (a repeat changes nothing), then fetch the subscription from Stripe and store its current state, so late or out-of-order events cannot undo a newer one.

Before payment, our own page shows price with tax, renewal period, first and later charges, and how to cancel, because Stripe's page may not show everything Japanese law asks for ([requirements](https://www.no-trouble.caa.go.jp/what/mailorder/)).

**Done when:** a Stripe test clock takes an account through subscribe, renew, fail and cancel with the right access each time; 200 simultaneous turns against a stand-in model stay inside the latency budget; the cost report gives yen per member; the end-to-end path passes in CI.

### Every phase has a wave

| Direction phase | Waves |
| --- | --- |
| F · Foundations | 0, 1 (worker package), 2 (queue, gateway), 4 (accounts, memory, entitlements, ledger) |
| 0 · Real homes | 1 (two owners' sites, six open sites, the extension, live looks by hand), 2 (four more owners, live looks in the app) |
| 1 · Taste | 1 (words, photos on every site, "has character" taught by marks), 3 (taps, memo, questions, implicit, learning from everyone), 5.3 |
| 2 · Coverage and trust | 2 (reader checks, proving at the source), 5 (twenty owners, recognised reader), 6.4 (mail door) |
| 3a · Watch and alert | 2 (push), 6 (email, drafts) |
| 3b · Sending and replies | 7, off |
| 4 · Paid launch | 4 (quotas), 8, billing off |

Real homes and alerts come before accounts, so the owner can use Matchi for an actual search early. Until Wave 4 can restrict access, home search runs only on the owner's Mac, so alerts reach its browser and not a phone.

---

## 6. Tests and evals

### 6.1 Tests: 12 cases and one browser path

| # | Test | Wave |
| --- | --- | --- |
| 1 | An unknown fee raises expected cost and spread, is listed as unknown, and never equals the zero-fee result | 1 |
| 2 | Each site's fixture gives the right rooms. A figure not on the page, a swapped fee, a lounge's size and a wrong total are each dropped, and two adverts for one room are tied together while two look-alike buildings are not (one table-driven case) | 1, then per source |
| 3 | Account B gets 404 for A's conversation, memories, uploads and handed-over homes, on every route that takes an id | 4 |
| 4 | A free account's model request contains no home tool, and home routes refuse | 4 |
| 5 | A session with home and style evidence gives the identical belief after those homes are deleted | 1, 3 |
| 6 | Candidates contain the true best home for at least 99% of sampled people on a fixed inventory, including friends who need two rooms in one house. The list holds every home that passes the musts exactly once, and none that breaks one. One room advertised twice never counts as two | 1 |
| 7 | Grounding rejects a rent from another home, an invented fee and an uncited look | 1 |
| 8 | A share house known only from a portal, a flat whose advert is over a week old, and a home at high risk of being bait keep their place in the list but can't be a pick until a check passes | 2, then 5 |
| 9 | A webhook with a bad signature is refused; the same event twice changes state once | 8 |
| 10 | Running a notification or inquiry job twice sends once | 2, 6, 7 |
| 11 | An inquiry is not sent without approval, after an edit, with the flag off, or without a legal record | 7 |
| 12 | After account deletion, no table with an `account_id` or its session ids has a row. The test finds those tables itself, so later waves are covered | 4 |

**Browser path** (`web/e2e/homes.spec.ts`): search, show more homes, open a local stand-in for a closed site and see its homes ranked by the extension with nothing pasted, remove a style word, see the order change, tap two photos, watch a full house, open the drafted inquiry. Playwright's Chromium loads the extension headless (_tried_).

### 6.2 Evals

| Eval | Command | Compared with | Ships when |
| --- | --- | --- | --- |
| **Home simulation.** Hidden budget, stay, preferences and taste. Hidden taste is "closest to a few loved photos" in the full 768 numbers, so the model is not marked on its own assumptions | `eval:homes` | Filters + cheapest; best 15 areas, then homes; no taste | Beats all three. In CI, regret may not exceed baseline × 1.1, nor calibration error baseline + 0.03, as today |
| **Twelve strangers**, and a fresh set each wave (below) | `eval:requests`, `--fresh <seed>` | The previous wave, kind by kind | Every automatic check passes. No kind of request drops by more than 5 points |
| **Crowd check**: 2,000 invented renters choose homes | `eval:homes --crowd` | The surveys in 3.1 | They pay 85–97% of budget on average, and pick buildings up to 10 years old more often than a random pick would |
| **Candidate recall** against ranking every home | `eval:homes --recall` | Mean belief only | ≥ 99% found, and mean loss ≤ ¥100 a month |
| **Held-out photo pairs** | `eval:pairs` | Coin toss; words only; words plus taps | Taps ship if they beat words only, at the lower end of the 90% interval |
| **"Modern" and "has character"** on 60 homes the owner marked, always judged by a score that hasn't seen them | `eval:marks` | Words; building year; shuffled marks | A word counts at 75% or better. Also reported for pairs within 15% of the same rent |
| **Open wishes**: 40 home-and-wish pairs marked by hand | `eval:wishes` | "Unclear" every time | At least 85% right, and no confident yes that is wrong more than once in 20 |
| **Golden briefs**: ten from the owner and people they know, of at least six kinds, on real homes, each marked "would inquire" or why not. Records how far down the first yes was, before and after two reactions, and which door it came through | `eval:golden` | Previous wave, and homes found by hand | Top 3 in 7 of 10, first twenty in 9 of 10; never fewer after |
| **The reader** on saved real pages with hand counts, kept private | `eval:reader` | The numbers in 2.9 | At least 95% of rooms right, and no wrong row past the checks |
| **Floor plans**: 40 of Able's, labelled by eye | `eval:plans` | The layout alone: 2K means no, larger means yes | At least 90% right, and at most one walk-through bedroom passed as private |
| **Style words and room types**: 30 hand-labelled photos per word | `eval:words` | Coin toss | A word affects ranking only at 75% or better |
| **Extraction**: 50 rooms per source | `eval:extract` | — | Every money field right |
| **Freshness, bait, alert delay, openings per operator, cost** | `report:homes` | First two weeks | Sets later thresholds |
| **Home conversations** in the nightly personas | existing job | Persona baseline | No drop |

**How it stays general.** The owner's request shaped the last draft too much: it could fully express only four of these twelve. So these people, all invented, are now the main test. The last column is what fitted on Able on Dec 26, 2026, as a rough guide.

| Who | Where | Budget a month | Needs | Fitted |
| --- | --- | --- | --- | --- |
| One person, simple | Shibuya in 30 min | ¥80,000 | 1R or 1K, 2nd floor or higher, separate bath | 121 |
| Foreign student | Takadanobaba in 35 | ¥65,000 | Foreign students welcome, no key money | 60 |
| Couple, two offices | Otemachi in 35, Shinagawa in 40 | ¥160,000 | 1DK or 1LDK, auto-lock, up to 15 years old | 111 |
| Family of four | Shinjuku in 45 | ¥230,000 | 3LDK, car parking | 28 |
| Someone with a cat | Roppongi in 40 | ¥130,000 | Pets allowed | 316 |
| Works from home | Nowhere in particular: calm and green | ¥120,000 | 1LDK, 35 m² or more | 141 |
| Older person | Ueno in 30 | ¥110,000 | Lift, older people welcome | 49 |
| High-end pair | Roppongi in 20 | ¥450,000 | 55 m² or more, lift, auto-lock, up to 10 years old | 27 |
| Three friends | Ikebukuro in 30 | ¥240,000 | Three bedrooms, a door each | 12 before floor plans |
| Pianist | Shibuya in 40 | ¥110,000 | Piano allowed | 27 |
| Three-month stay | Tokyo station in 30 | ¥150,000 | Furnished, short lease | 60 |
| Knows the area | 15 minutes' walk of Shimokitazawa or Sangenjaya | ¥95,000 | 20 m² or more | 13 |

- **Asked three ways:** plain English, Japanese, and messy voice typing. All three must give the same request shape in at least 90% of fields.
- **A fresh set at the end of every wave**, made from the last commit's hash: one to six people; destinations, places or neither; a budget between the 10th and 90th percentile of the market for that group; a stay; up to six wishes, some of which no fact covers. Nobody can prepare for it.
- **What is checked without a person:** no home breaks a must, the budget or a firm limit. None that passes is missing. Every figure matches the stored page. The answer says what was assumed, what no advert states and what was not read. Something useful always comes back: homes, the nearest misses and why, or one plain sentence that it is out of reach.
- **Both sets run on a snapshot** of saved pages in `data/private/`, refreshed at most once a week, so they cost no page loads. Results are listed by kind of request, worst first.
- **`pnpm check:private`** fails if a word from `data/private/words.txt` (the owner's schools, stations, home names) appears in a tracked file. It protects their privacy and catches overfitting in one go.

**Why 300 pairs, not 100.** Two methods that differ by 5 points will disagree on perhaps 60 of 300 pairs, which is only just enough to tell them apart. 300 pairs take about 15 minutes. One person's pairs prove it for one person, so five more people should do it before paid launch.

**Two more numbers to watch:** how many people install the extension or hand over a page, and how often an owner confirms each portal's homes. The first says whether door 3 deserves more work. The second sets `still_free`.

**The number to watch from day one:** the share of searches where someone saves, opens the source of, or drafts an inquiry for a top-3 home, and how far down the list the others were.

---

## 7. Interface

Follow `web/DESIGN.md`: existing colours, Archivo for decisions, IBM Plex Mono for station labels, thin rules, aligned figures. Photos sit in a plain frame and never tint the page. No pause or play controls anywhere; reduced motion is followed automatically.

**Layout.** The right-hand pane, and the phone sheet, gain an **Areas | Homes** switch. Conversation, brief and map stay put. Every home that fits is a dot on the existing map, the first twenty larger. Selecting a card or row highlights its dot and the reverse.

**The answer has two parts:** three picks as full cards, then "139 more homes fit" and the ranked list.

**Home card**, top to bottom:

1. Photo, loaded from the listing's own site and naming it, where `photo_display` allows; otherwise a quiet panel linking to "See photos on Oakhouse". If a picture fails to load, the panel takes its place. Never a stock image.
2. House name in Japanese and English; area, station and walk.
3. **¥68,000 a month** and, separately, **¥54,000 to move in + 2 unknown**.
4. "¥74,800 a month over 8 months" with a link showing the sum.
5. Strongest reason, then the compromise, in one line each.
6. Who confirmed it and when, in the words of the table in 2.8, and the source link. If other agents advertise the same flat: "Cheapest of 3 adverts. ¥6,000 a month less than on R-Store", which opens the list.
7. "I'd ask about this", "Not for me", Watch, and "Why this one?"

**The list.** Twenty rows at a time, then **Show 20 more**. A row has a small photo, area and station, monthly cost, cost to move in, each person's commute, one short reason or trade-off, and a mark for who confirmed it. Tapping it opens the same sheet as a card. Above the rows: sort (Best for you, Monthly cost, Cost to move in, Commute, Size, Newest), and the person's own wishes as filter chips. Similar homes in one building share a row. The list never reorders by itself.

**Home sheet:** photos by room; a fee table with every fee as an amount, "None" or "Not stated"; commute to each destination; house rules; what the photos do not show; source and history.

**Where I looked**, a quiet panel under the homes. It is part of the answer, not an advert:

- One line per place read: "Oakhouse · 61 rooms · 12 min ago".
- One line per closed site: "SUUMO · open with your filters". With the extension the line becomes "SUUMO · 28 homes · just now" by itself. Without it: "Add Matchi to your browser, and pages you open are read for you", with "or copy the page and paste it here" underneath.
- "Ask an agent": the ready-made message in Japanese, with an English copy underneath, and a copy button.

**Questions**

- **Style words come first:** "How should it feel? A few words is enough", with tappable suggestions.
- **Style grid**, for anyone who would rather look: 12 photos, "Tap two or three you'd want to live in", plus "None of these".
- **Photo pair:** two lounges side by side, with "Can't choose".
- **"Not for me"** offers the reasons in 2.4. A reason is optional.

**Taste memo:** chips under "What I think you like", each with remove and flip. Below it: "From your words, and 5 photos". A change re-ranks and offers Undo, following the reorder timing in `MATCHI-AGENT-EXPERIENCE.md`.

| State | What the page shows |
| --- | --- |
| Loading | Card outlines at final size, and the real step being run |
| Nothing fits | The limits that excluded most, and what each change would open. Applied only when confirmed |
| No homes in this area | "I can't see homes here yet", and nearby areas that have some |
| Looking live | "Reading Tokyo Sharehouse, 34 of 90 pages. 5 homes fit so far." Stored homes are already on screen |
| Hundreds fit | The three picks and the first twenty as usual, then one question: "312 homes fit. Would you give up a separate bath?" |
| Adverts silent on a must | "212 adverts don't mention pets, so I left them out. Show them" |
| A wish no advert states | "Adverts don't say if there's room for a surfboard. I've put it in your question to the agent" |
| Out of reach | One plain sentence, then the nearest thing: "I only know rentals, not homes for sale" |
| Still reading a big site | "I read 300 of about 900 flats at Housecom", with **Read more** |
| A site only you can open | "SUUMO doesn't let me read it, so you'll have to open it. Your filters are set." One link |
| Page read by the extension, or pasted | "Read 28 flats. 2 were unclear, so I left them out." The 2 can be opened and corrected. On the site itself: "Matchi: #2 for you" beside each home in the first twenty |
| Nothing readable on the page | "I couldn't find any homes there. Was it a results page? A screenshot works too" |
| Wrong site or a private page | Nothing is sent. "That doesn't look like a listing page, so I didn't read it" |
| A share house only a portal shows | In the list at its true rank: "If it's still free, this would be your #1", with the question ready to send |
| An agent's advert | "Able advertises it, updated today. Ask if it's still free", with the question written |
| Walk-through bedrooms | "14 two-room flats left out: one bedroom leads through the other." Opens the list, for people who don't mind |
| Floor plan not read | "Can you reach both bedrooms without crossing one of them?" beside a link to the plan. One tap |
| No photo of the inside | "The advert doesn't show the rooms. I've asked for photos in the draft" |
| Photos of another room | "These photos show another room in the building" |
| On a closed site, photos not seen yet | "I haven't seen its photos. Open it and click the Matchi icon". Afterwards: "Modern, from 4 photos on your screen" |
| Reported gone | "Someone found this one gone today. Checking" |
| Price depends on the stay | "¥84,000 a month for 6 months or more, ¥89,000 for less", using the person's own stay |
| Can't be rented for that long | Not in the list. Counted in "why isn't X here?" |
| No sources enabled | Homes tab hidden; neighbourhood search is unchanged |
| Checking | "Checking it's still open…" on that card only |
| Stale | "Last seen 3 days ago. I couldn't check it today." Can't be a pick |
| Check failed | "The operator's site didn't answer. Last confirmed yesterday" |
| Fee unknown | "Key money: not stated". Never ¥0, never hidden |
| Listing gone | Card stays, marked "Just closed"; the next home and "Watch this house" are offered |
| Opening soon | "Opens 25 Jan" on the card, in the same list as rooms free now |
| House full, but worth it | Under **Worth waiting for**: usual rent, why it would win, and **Watch** |
| Two friends, one room free | "One room is free. I'll tell you if a second opens", with **Watch** |
| Watching | "Watching 3 houses, and anything that would enter your top 3. Last looked 12 min ago" |
| Few homes exist | "Only 11 rooms fit, from 5 operators", then what one change would open, then **Watch** |
| Order changed | "Order changed. Update list". Nothing moves by itself |
| Taste unsure | "I'm still learning your style" in place of a taste reason |
| Sample data | "Sample home" on every card |
| Not signed in, or free | What home search does and how to get it. No blurred or fake homes |
| Offline | Last results, marked with their time |

**Access.** Every photo choice is a real button with a description from its label ("Lounge, warm wood, indirect light"). Order changes are announced once. All card actions work by keyboard, and nothing depends on colour alone.

**Voice.** "72% likely to be within ¥2,400 a month of the best home I know of." "The listing doesn't show the kitchen, so ask." Never "perfect", "guaranteed" or "cheapest in Tokyo". Japanese advertising rules want evidence for superlatives ([code](https://www.rftc.jp/webkanri/kanri/wp-content/uploads/2025/08/20250826_kiyakushuu.pdf)).

---

## 8. Rollout

| Flag | Default | Turning it off |
| --- | --- | --- |
| `HOMES_ENABLED` | off | Home tools, routes and tab disappear. Saved evidence stays readable |
| `HOMES_SAMPLE` | off, impossible in production | Sample rows are filtered |
| `LIVE_LOOK_ENABLED` | off. A site that reserves its rights also needs `owner_ok_at` | Door 2 closes. Its sites move to door 3, as links |
| `EXTENSION_ENABLED` | on with homes, for the owner only until the lawyer answers | Matchi ignores the extension; links stay |
| `PASTE_ENABLED` | on with homes | The paste box disappears; links stay |
| `CARD_PHOTOS` | `off`. `owner` shows every site except those marked `none`, and is impossible in production, like sample homes. `preview` shows only sites marked `preview` or `full`, and needs a legal record | Cards link to the photos instead |
| `MAIL_DOOR_ENABLED` | off | Mail to private addresses is dropped unread |
| `listing_sources.enabled` | false | That source stops within one request; its homes leave results at the next refresh |
| `TASTE_ENABLED` | on with homes | Every taste value becomes 0.5 |
| `FITTED_PRIORS_PATH` | unset | Exists today. Unset it to return to the hand-set starting assumptions |
| `ACCOUNTS_ENABLED` | off | Anonymous only, as today |
| `ALERTS_ENABLED` | off | Openings are recorded, nothing is sent |
| `INQUIRY_SEND_ENABLED`, `REPLY_READING_ENABLED`, `BILLING_ENABLED` | off, and need a legal record | Drafting still works; access comes from grants |

**Order for the first production release.** The owner runs it; nothing here is automatic.

1. Deploy the Wave 0 API, which can **read** the new evidence, with everything off.
2. Run `pnpm db:migrate`. Every migration only adds, so the previous version keeps working.
3. Confirm functions run in `sin1` and use the pooled database address. Turn off scale-to-zero only when the always-on worker starts.
4. Start the worker with no source enabled: on the Mac for the trial, on Fly once people pay. It needs the direct address for its notifications.
5. Set the domain, then `ACCOUNTS_ENABLED`.
6. Record each source's terms check or permission, enable it, and hand-check 50 rooms. Keep door 2 closed for other people until the site or the lawyer has answered.
7. Grant `homes` to the owner only, and turn on `ALERTS_ENABLED`. Use it for two weeks of real searching, then invite people.
8. Record legal clearances, then the last three flags one at a time.

**Rolling back.** Turn flags off first. Do not roll the API back past Wave 0 once home evidence exists: older code cannot parse it and would treat those conversations as outdated.

---

## 9. Needed from you

Nothing stops the build from starting. **Items 1 to 4 matter most.** They take under an hour, and no one else can do them.

| # | Item | Exact step | Wave | Without it |
| --- | --- | --- | --- | --- |
| 1 | **Ten briefs, then the verdicts** | Yours is one. Get nine more from people unlike you: a couple, a family, a student, someone with a pet, someone who works from home. They write as they would to a friend, with links to any homes they found by hand. After Wave 1, mark each answer "would inquire" or say why not. About 30 minutes in all, repeated briefly after each wave | 1 | The twelve strangers still test it, but it stays labelled "not yet judged by a person" |
| 2 | **Three saved pages** | In your own browser, open one results page each on SUUMO, HOME'S and GaijinPot with your real filters. Save each as "Web page, HTML only" in `data/private/pages/`, which git ignores, and paste the three addresses into a text file beside them. 5 minutes. Then, at the end of Wave 1, load the extension: `chrome://extensions`, Developer mode, Load unpacked, `extension/dist` | 1 | The extension is tested only on the sites I could open, and closed-site links open unfiltered |
| 3 | **Live looks: answered, please correct me if I misread you** | On Dec 26 you said live search is for your own use and asked for photos to be looked at everywhere. I took that as a yes to Matchi reading Tokyo Sharehouse, CHINTAI and R-Store, photos included, for your own testing on your own Mac. Their terms reserve their rights, but I found no ban on reading | 1 | Say "no" to any of them and it goes back to being a link. Able, Housecom and goodroom still work |
| 4 | **Your eye: 60 marks, then 300 pairs** | Wave 1: `pnpm eval:marks`, mark 60 homes modern or dated, and character or plain. 10 minutes. This teaches Matchi what you mean by "cool". Wave 3: `pnpm eval:pairs`, 15 minutes | 1, 3 | Style rests on my own eye, and Matchi says "modern", never "cool" |
| 5 | **Permission emails** | Send the draft below, first to Global Trust Networks (Best-Estate), then Able, Housecom, CHINTAI, Tokyo Sharehouse, goodroom, TOKYO β, GG House, Arealty, R-Store and Oakhouse. One yes can add thousands of homes, and answers the permission question for that site | Any time | Everything still works for you. Other people see fewer homes, and fewer photos |
| 6 | **300 photo labels** | Review page, about 40 minutes | 3, 5 | Untested style words stay switched off; condition stays uncertain |
| 7 | **A domain** | Buy one; point `www` and `api` at Vercel | 4 | Accounts work locally, not in production. Passkeys are tied to the domain, so choose it once |
| 8 | **Legal opinion** | Ask a 宅建業 lawyer: do personalised recommendations with drafted inquiries count as 媒介? Does sending for a member? Does a flat fee help? Three published MLIT answers found sites were not 媒介 when they stayed out of exchanges ([1](https://www.mlit.go.jp/sogoseisaku/point/content/001765675.pdf), [2](https://www.mlit.go.jp/sogoseisaku/point/content/001767937.pdf), [3](https://www.mlit.go.jp/sogoseisaku/point/content/001845439.pdf)); none covers sending for someone. Also cover reading owners' and agents' public pages and keeping the facts, live looks at sites that reserve their rights, a browser extension that reads a page the member opened and the photos on their screen, a page they paste or an alert email they forward, reading photos for their style (著作権法 30条の4), showing each site's own preview picture beside its link (47条の5, [guidance](https://www.bunka.go.jp/seisaku/chosakuken/hokaisei/h30_hokaisei/pdf/r1406693_17.pdf)), 特定商取引法 and data sent abroad | Before 7 and 8 go live | Both are built and stay off |
| 9 | **Resend** | Create it, verify the domain, add `RESEND_API_KEY`. The free plan is enough for the trial | 4, 6 | Local inbox |
| 10 | **One alert email** | Set up a new-listing alert on SUUMO for a real search and save one of the emails into `data/private/pages/` | 6 | The mail door waits |
| 11 | **Fly.io** | Create an app in `sin`, add the direct database address and model key | When people pay | Worker runs on your Mac, ¥0 |
| 12 | **Neon and Vercel paid plans** | Neon with scale-to-zero off; Vercel Pro. Confirm region `sin1` now, which is free | When people pay | Local, then free tiers |
| 13 | **Stripe** | Open a Japanese account, add test keys, later live keys and prices | 8 | Local stand-in |
| 14 | **Seller details and privacy policy** | Legal name, address, phone; confirm wording with the lawyer | 8 | Marked drafts, billing off |
| 15 | **Price** | Decide after two weeks of cost figures. ¥1,480 a month is only a placeholder | 8 | Access by grant |
| 16 | **ai& limits** | Check your image and rate limits in its console, and set a spending cap. Floor plans are sent as pictures | 1 | The ¥500 cap is enforced only by our own counter |
| 17 | **Being a recognised reader** | Needs a registered business and the page at `/bot`. Then apply on Cloudflare's form | 5 | Some sites keep blocking us, and we keep taking no for an answer |

**The permission email.** Fill in the braces and send it from your own address.

> 件名：掲載物件の情報利用についてのご相談（Matchi）
>
> {会社名} ご担当者様
>
> 突然のご連絡失礼いたします。東京での部屋探しを手伝うサービス「Matchi」を開発しております、{氏名}と申します。
>
> 貴サイトの物件情報のうち、賃料、費用、面積、最寄り駅、空室状況などの事実のみを、出典名と貴サイトへのリンクを付けて検索結果に表示させていただけないでしょうか。お申し込みはすべて貴サイトで行っていただきます。
>
> ・手数料や広告料は一切いただきません。
> ・説明文は転載しません。写真は、お許しをいただいた場合のみ表示します。
> ・写真の雰囲気（モダン、木目調など）を自動で分析し、結果の数値のみを保存させていただくことがあります。
> ・アクセスは3秒に1回以下とし、ご指定の頻度や時間帯に従います。
> ・ご連絡をいただければ、当日中に停止し、データを削除します。
> ・CSVやAPIでのご提供が可能でしたら、そちらを利用いたします。
>
> ご検討のほど、よろしくお願いいたします。{氏名・連絡先}

In English: may we show facts only (rent, fees, size, station, availability) with your name and a link, with every application made on your site? We take no commission, copy no descriptions, show photos only if you agree, may measure a photo's style and keep only the numbers, read at your pace, stop the same day you ask, and prefer a CSV or API if you have one.

---

## 10. Hostile review

I reread this looking for reasons it would fail. The eight weakest points, and what changed:

1. **Supply can still fall short.** "No ban found" is not permission. An operator can object or block us, and small operators change their pages. _Fixed as far as a plan can:_ no source is essential, each can be switched off the same day, readers check themselves, and Wave 1 records misses as _not enough homes_ separately from _wrong order_, so we learn early which one is true. If five operators still leave most briefs short, the answer is a partner feed, not more ranking work.

2. **Taste is tested on one person's eye.** The 94% and 96% come from 47 photos and 63 flats that I labelled myself, leaving out the unclear ones, which flatters both. "Has character" rests on 32 flats, also mine, and does worse where rent can't help it. _Fixed:_ every word starts switched off until it passes its own check, "cool" has to pass again on the owner's marks, and the owner's pairs decide the rest.

3. **The confidence figure could mislead.** "72% likely to be near your best" is only about homes Matchi can see. _Fixed:_ the wording is always "of the homes I know of", the page states how many homes from how many operators were compared, and calibration is part of the CI gate.

4. **People may not install an extension.** Many never add one, and phones can't. _Fixed as far as a plan can:_ the answer must be good without it, which is why Housecom and goodroom joined Able; alert emails and a screenshot cover phones; and we count how many people hand over a page at all. If fewer than one search in five includes one after a month, stop investing in door 3 and put the time into permissions. The extension also raises the same legal question as pasting, more sharply, because Matchi supplies the tool. So only the owner uses it until the lawyer answers.

5. **Live looks rest on my reading of a few sites' terms.** I found no ban, but I am not a lawyer, and "no ban found" is not a yes. A site could object, block us, or see harm in it. _Fixed:_ sites that reserve their rights work only for the owner, all of them keep nothing beyond a day and cap at 200 pages a day, and a no moves the site to door 3 in one setting. Flats now come from five open sites instead of three, so losing one leaves the others. Matchi never answers a block by hiding.

6. **A flat's advert is not a promise.** I could not measure how often an advertised flat is really free, because only the agent knows. _Fixed as far as a plan can:_ the card names the agent and the date and never says "free", the question is written and ready, and every "Was it still there?" answer corrects the odds. If fewer than half turn out to be there, agents' adverts stop being picks until checked.

7. **The invented crowd is still invented.** It is fitted to one survey of renters under 30, and I chose how much people care about four things I could measure. The 35–57% and 86–93% would move with other choices. _Fixed as far as a plan can:_ the direction is safe, since real renters ask about five homes and pay near their budget. The exact figures are replaced by what people really choose as soon as there is any (3.8), and the golden briefs record how far down each first yes was.

8. **"Works for anyone" is easy to claim.** Only the search and the filters were run for all twelve strangers. Nobody has run the whole chain, from the words to a home they'd ask about, for more than the owner's request. _Fixed as far as a plan can:_ the strangers and a fresh set run every wave with the worst kind listed first, and nine of the ten golden briefs come from people unlike the owner.

**How the main decisions fail by month six, and what would show it**

| Decision | Likely failure | Early sign |
| --- | --- | --- |
| In-process inventory | Instances disagree briefly after a change | A closed room shown more than 60 s after its row changed |
| Taste in 12 numbers | It misses something people care about, such as ceiling height | Many "looks" rejections of homes with a high taste value |
| Memory carries over | Old preferences outlive a change in life | People often delete the same kind of memory |
| Polling | People leave before results arrive | Most pending checks finish after the page closes |
| One queue in Postgres | Crawling slows chat | Chat queries slow down while crawls run |
| Self-hosted embeddings | Weaker than hosted ones | Task 3.4's comparison against `gemini-embedding-2` |
| One general reader | A wrong figure slips past the checks. One of nine did in testing | Any money field wrong in the weekly sample of 50 rooms |
| Many small fixes | Upkeep eats the time they save | More than two hours a week on repairs |
| Agents' adverts as picks | People ask, and the flat is gone | Fewer than half of the "Was it still there?" answers are yes |
| Floor-plan reading | A walk-through bedroom passes as private | Friends reject a flat for its layout after the plan was marked fine |
| Live looks | A site changes its order or layout and good homes silently go missing | Free rooms found per page halves between two weeks |
| Handed-over homes | Someone hands over a scam and Matchi ranks it first | Homes from closed sites with a low-rent warning that people still ask about |
| The extension | A site changes its page, or objects | Homes read per opened page falls by half; any message from a site |
| The long list | People drown in it | Most first yeses come from below the twentieth row |
| Alerts | Too many, so people switch them off | Alerts opened falls below a third |

---

## 11. What was tested on real data, and what it changed

On Dec 25 and 26, 2026, at no cost. The pages and photos were deleted afterwards. Pages were opened at least 3 seconds apart, under an honest name, and I stopped wherever a site refused. The first ten rows are from the second day.

| Question | Result | Effect on the plan |
| --- | --- | --- |
| **Does it work for people unlike the owner?** Twelve invented requests, run on Able | Yes for finding and filtering: 24 pages read, and between 12 and 316 flats fitted each person (6.2). Able ignores the rent limit in its address and lists dear flats first, so on the first page only 1 of 100 fitted a simple studio request. Sorted cheapest first, every flat within budget was read | D23, reading order (2.8) |
| **Is three enough?** | No. Renters asked about 4.9 homes on average in 2026, and between 4.1 and 5.9 every year since 2015 ([RSC](https://www.rsc-web.jp/webkanri/kanri/wp-content/uploads/2026/10/3215fb7f54713696ae0099656ea32852.pdf)). Our first three include one of a person's five favourites 35–57% of the time, the first twenty 86–93% (_simulated_, seven requests) | D22, the list (3.4) |
| **Does the ranking send people where they really go?** | No, it didn't. Its crowd paid 66% of the budget. Real renters paid 99–106% of the rent they had planned ([at home](https://athome-inc.jp/wp-content/themes/news/pdf/under30-202311/under30-202311.pdf)) | D24, the value of a home (3.1) |
| **Which pages first, when a site is too big to finish?** After a quarter of the pages, how often had one of a person's five favourites turned up? | Nearest the station 91%, top of the budget down 90%, random 86%, newest building 83%, cheapest first 62% (_simulated_, four requests) | Read in bands from the budget down |
| **Building age or photos?** 63 flats from two agents, labelled by eye before I saw their age | Photos 96%, age 92%, both together 97%. Among older buildings age pointed the wrong way (27%) and photos were right (97%). 68 of 87 flats had a labelled photo of the inside | D25, photos on every site (3.5) |
| **Can the free photo score see "cool"?** 12 flats with character against 20 plain new ones | Not from words: 59%, no better than chance. Taught by examples, yes: 73% after four marked flats of each kind, 78% after eight, 82% with all (68–93), always on flats it had not seen. Shuffled marks gave 49%, and did as well as the real ones once in 200 tries. Among pairs with almost the same rent, 67% | D28, `teachWord` (3.5) |
| **Can pasting go away?** A 40-line extension on a saved results page | Yes: 35 of 35 homes with the same figures as reading the file directly, 0.14 s from click to ranked, ten ranks shown on the page, nothing fetched by the extension. Not tried on SUUMO itself | D26 |
| **Can photos on a closed site be judged without downloading them?** The same 63 flats, their photos shown on a page I built and read off the screen by a test extension | Yes: 96% when photos are 240 pixels wide or more, 94% at 160, 92% at 100, against 96% from the files. All 135 photos were found and nothing was fetched. The test had a broader permission instead of a real click on the icon | D25; door 3 (2.8); task 2.7 |
| **May a card show a photo?** Nine sites | Technically yes on all nine: their pictures load inside another page. Oakhouse, Tokyo Sharehouse, R-Store, goodroom and Housecom publish a preview picture for each home. COURI and BeGood tell search engines that large previews are fine | D27, rule 4 in 2.6 |
| **Are there more open flat sites?** | Housecom and goodroom, with no ban found. 3 of 16 Able flats were also on Housecom, all at the same total rent. One more looked like a match on size, floor, year, rent and station, but was another building | Both join in Wave 1. Names decide first (3.6) |
| How many rooms are actually free? | 808 rooms in 33 Oakhouse houses: 84% full, 9% free, 7% opening on a stated date | Hunting and alerts moved to Wave 2 |
| **Does the whole chain work on one real request?** Two people, two destinations, two private rooms within budget, at least six months | Yes. Our station times chose the areas. 90 pages of one portal gave 340 houses, then 56, then 28 that fitted, in about four and a half minutes | Doors, streaming results and the 90-page limit (2.5, 2.8) |
| **Is a portal's "free" true?** 73 rooms in 17 houses, compared with their owners' own pages | 54 were free or opening. At least two houses were wrong on every room. The portal's "last updated" date did not predict it. Three houses carried the same date: two matched on every room, one on none | D17. `still_free` starts at 0.74 |
| **What does the owner's page add?** | On 42 confirmed rooms from one operator it gave an opening date for each, only 3 of them free now. It asked ¥5,000 more a month on 39, because the portal showed the price for six months or longer. At another operator, both rooms the portal offered to men and women were women-only | Prove before recommending; price by length of stay |
| **Do photos still matter?** | Yes. The house with the best commute was an old wooden building with a green floor. A newer one, five minutes further out, had the look the request asked for | Proving a home at its source brings its photos (3.5) |
| **Can a smarter reading order save pages?** | Hardly. After 25 of 56 houses, nearest first found 10 of the 28, biggest first 12, and random order 12.5 on average | No shortcut is claimed |
| **Does pasting a page lose anything?** | No. 72 of 72 rooms identical over five sites, in Chromium on offline copies. If a browser drops class names, comparing shape still finds 70 | D10, 2.9 |
| **How good is one general reader?** | 49 of 53 rooms on ten unseen pages. On 56 unseen portal pages it missed every page with a single room; after general fixes, 164 of 169 | 2.9 |
| Do flats that state friends may share exist in budget? | At R-Store, few. Of 375 flats marked "room sharing allowed", 313 were taken, about 62 free, and 4 had two bedrooms within ¥200,000 a month with fees | `friendsMayShare` is a filter. R-Store is worth a live look |
| **Is there a flat source as good as the closed portals?** 23 wards, plus one real request for two people | Two. Able's own site has 17,138 flats; one page held 23 in budget. CHINTAI has 98,258; ten pages gave 149 adverts, or 130 flats in budget and within 40 minutes for both | Both join in Wave 1 |
| **Are two-room flats really two rooms?** 82 floor plans, labelled by eye by me | Often not. Of 42 newer 2K flats, 41 have a walk-through bedroom and one was unclear. Of 16 newer larger flats, 12 passed. Of 24 older flats, 16 passed and 7 were unclear | D20, 2.10. It cut my own shortlist: five of the eight flats I had picked for this request failed |
| **Is the same flat on several sites?** 15 free flats from R-Store, looked up on CHINTAI the same day | At least 7, matched on room number and size. The rent was the same for five and lower for two, by ¥6,000 and ¥10,000 a month | D21 and step 5 of 2.8 |
| **Do agents offer the same terms?** 21 flats advertised more than once on CHINTAI | Not always: 5 differed. One was ¥10,000 a month cheaper, another asked ¥147,000 less key money | Show the best advert, list the rest |
| Do an agent's own page and its portal advert agree? | Yes: 12 of 12 Able flats had the same rent and size on both. That shows consistency, not that the flat is free, since both come from one system. One listed a guarantee deposit only on CHINTAI | An agent's advert is one voice, not two |
| Can friends take two studios in one building instead? | Sometimes: 7 of 19 Shinjuku buildings had two or more under ¥95,000, all under 18 m². With "foreign students OK" as well, almost none | A near miss (5.5), not a main option |
| Are search-engine snippets good enough? | No. Results were 194 to about 5,000 days old | Web-search panel dropped |
| Is a portal's headline price the price? | No. Of nine central two-bedroom flats advertised under ¥200,000 on one site, one cost ¥322,000 a month, all in, for a year | D19 |
| Did I miss anything obvious? | Yes. Oakhouse's sitemap also lists 1,113 ordinary apartments, which I had not noticed | Oakhouse is read for both kinds |
| Can other operators' pages be read? | Of the 11 sites that loaded, 7 showed several rents in ordinary HTML and none blocked all robots. Five more addresses did not load; I had guessed some of them. Terms not read | One reader per operator, five by Wave 2 |
| Can the free photo model see style? | "Modern, not dated" ordered 94% of pairs correctly (90% interval 88–99%), on 47 photos from 33 houses | Style words work from Wave 1; paid labelling dropped |
| Was the first draft's taste formula right? | No. Rescaling cost 9–12 points | Formula corrected |
| How fast do photo taps teach taste? | Slowly: 61% after one, 73% after ten, for a preference the photos could only hint at | Words first; tighter limit on taps |
| Would naming the styles that taps teach be better? | Mixed: up 4 points for one simulated person, down 7 for another | Not adopted |
| Can a free local model read listing pages? | No. Two installed models gave nonsense on this Mac's graphics chip; one failed on the processor | Readers are code; every figure is checked against the page |
| Can a pair of friends be served by hand? Two rooms in one house, up to ¥100,000 each, opening within 45 days of each other | Yes. All 176 Oakhouse houses and two other operators were read. Several houses in central Tokyo qualified | Friends' search is realistic on supply. `maxGapDays` starts at 45, because 30 dropped a good home with a 38-day gap |
| Is the advertised rent what you pay? | No. One operator showed ¥77,000; fees brought it to about ¥101,700. That rent also needed a two-year contract, and one year cost ¥4,000 more a month | Rank and filter on the full monthly cost for the person's length of stay. Store rent per contract length. Never show a headline rent alone |
| Is move-in cash fixed? | No. At Oakhouse it changes with the day you move in: the 21st onwards adds the next month's rent | Work out move-in cash for the actual date, and say when a different day costs less |
| Do we have commute times for every house? | No. Stations outside our data, such as Ichikawa, Toda and Tachikawa, had none | Show "commute not known" and offer the map link. Never drop the home silently or guess |
| Did reading only part of a source mislead? | Yes. The two most central houses appeared only in the second half of the pages | Do not call a search complete until the source's crawl is complete. Otherwise the answer says how much was read |
| How long does a photo take? | 31 ms | The earlier guess of 0.2–1 s was wrong |

**Five tests that nearly fooled me.** I first matched each floor plan to the nearest link on the page. Every one landed on the wrong flat, and it only showed because I had already seen one of the plans. Match on the listing's own number. And my first photo test looked excellent, but most of the "dated" photos came from one operator, so the model may only have been recognising the company. I repeated it with a single operator. Any later test must split by operator and by house. On the second day my first reader for Housecom missed its main list, and I briefly believed no Able flat was on it. Count the rows against the page's own number before drawing a conclusion. And "cheapest first" looked like the best reading order until I noticed that my invented people loved cheap homes far more than real ones do. Last, reading photos off the screen first scored no better than chance, because the captured picture was half the size I had assumed and every crop sat in the wrong place. Look at what was cropped before believing a score.

**Still unproven:** that a real person would inquire about a top-3 home; how often an advertised flat is still free; that a vision model can read floor plans or check an open wish; that the owner's idea of "cool" can be taught as well as mine was; that the extension works on SUUMO, HOME'S and GaijinPot themselves, which I could not open, how big their photos appear there, and that people will install it; what the alert emails contain; that taps help beyond words for real people; that small operators' terms allow this; how reliable opening dates are; and how well learning from other people works, since there are none yet.

---

## 12. Addresses the builder needs

Opened on Dec 25 or 26, 2026 unless marked otherwise. Check each again before use. Every filter code below belongs in its site's `codes` map, next to our own fact.

| Site | Search address | Notes |
| --- | --- | --- |
| Tokyo Sharehouse | `https://tokyosharehouse.com/jpn/area/search/{area}/`, then `/page:{n}` | Ten houses a page; free first, then opening soon, then full. Status words: 空室, 空室予定, 満室 |
| | `https://tokyosharehouse.com/jpn/house/room/{house}/empty/` | Free rooms only: rent, fee, size, who may live there, notes, operator's name. Rent notes say when a price needs six months or more |
| | `https://tokyosharehouse.com/jpn/house/detail/{house}/` | Deposit, minimum stay, house rules, last-updated date. Never read its resident statistics |
| Able | `https://www.able.co.jp/list/?p=10&prefkey=tokyo&g=13101&g=13102&cf=0&ct=0&k=1&m=4&m=5&o=2&i={page}` | One `g` per ward code, several in one request. `p=10` gives 100 flats a page. **The rent limit `ct` is ignored**, so sort with `o=2` and stop where rents pass the budget. `o`: 2 cheapest, 3 dearest, 4 largest, 6 newest building, 8 recommended. `m`: 0 1R, 1 1K, 2 1DK, 3 1LDK, 4 2K and 2DK, 5 2LDK, 6 3K and 3DK, 7 3LDK, 8 4K and 4DK, A 5K and up |
| | The same address, more filters | `n`: 0 2nd floor or higher, 1 parking, 3 south, 4 move in now, 5 piano, 6 pets, 7 office, 8 women only, 9 older people, B include fixed-term, C instruments, **F has photos of the inside**, G motorbike, H foreign students, L two people, M free rent. `t`: 0 separate bath, 1 aircon, 2 indoor washer, 3 auto-lock, 4 wood floor, 5 lift, 6 balcony, 7 system kitchen, 8 induction, AA free internet, B loft, C delivery box, D gas stove, F reheating bath, G video intercom, H corner, J closet, K walk-in closet, Q bicycles, S washstand, T top floor, U furnished, V bathroom dryer, W two burners, X or Y card payment. `h` age: 0 new, 1 1 year, 2 3, 3 5, 4 10, 5 15, 6 20, 7 25, 8 30. `j` walk: 1 3 min, 2 5, 3 7, 4 10, 5 15, 6 20. `jks=2` added within 3 days, `3` within 7. `sf` and `st` size, `s=1` no deposit, `r=1` no key money, `b=3` houses |
| | `https://www.able.co.jp/detail/Detail.do?bk={18 digits}` | Room sizes in words, who may share, every fee, the agency discount, the update date. Photos are the `awsorg` images; `title` names the room, though some have none. Add `?interpolation=lanczos-none&output-quality=80&resize=342:*` for a small copy. Do not open `/servlet/qr/`, `/display/`, `/api/` or `/common/api/` |
| Housecom | `https://www.housecom.jp/tokyo/{ward}ku-city/?cc_hrf=70000&cc_hrt=80000&cc_icm=1&cc_mdr[]=2&tag[]=11&sort=0&page={n}` | Ten buildings a page. `{ward}` is `shinjuku`, `bunkyo`, `ota` and so on. `cc_hrf` and `cc_hrt` rent in yen, `cc_icm=1` fees included, `cc_mnf` and `cc_mnt` size, `cc_wtm` walk, `cc_byr` age, `cc_nbm=1` no deposit, `cc_nrm=1` no key money. **Rent moves in steps of ¥5,000 and size in steps of 5 m²; anything else answers "page not found".** `cc_mdr`: 1 1R, 2 1K, 3 1DK, 4 1LDK, 5 2K, 6 2DK, 7 2LDK, 8 3K, 9 3DK, 10 3LDK, 11 4K, 12 4DK, 13 4LDK and up. `sort`: 0 cheapest, 2 newest advert, 3 nearest station, 4 largest, 5 newest building. The total counts one advert per shop, so real homes are about a third of it |
| | `tag[]` | 11 separate bath, 13 reheating bath, 15 bathroom dryer, 19 washstand, 21 video intercom, 22 auto-lock, 23 delivery box, 24 smart key, 26 walk-in closet, 33 balcony, 38 aircon, 39 wood floor, 42 floor heating, 43 indoor washer, 44 loft, 49 designer, 50 barrier-free, 51 renovated, 52 redecorated, 53 furnished, 54 appliances, 55 ground floor, 56 2nd floor or higher, 57 top floor, 58 corner, 59 south, 67 city gas, 70 lift, 71 cameras, 74 parking, 78 bicycles, 79 motorbike, 86 quake-resistant, 89 pets, 90 instruments, 91 two people, 92 friends may share, 93 students, 95 women only, 96 older people, 97 foreigners, 100 office, 101 monthly, 109 no guarantor person, 110 move in now, 154 free rent, 155 free internet, 157 and 158 card payment |
| | `https://www.housecom.jp/room_{id}/` | Every fee, lease, move-in date, the update date **and the next one**, about 18 photos whose `alt` names the room, and a preview picture. `/build_{id}/` lists each room once per shop and shows past rents. Do not open `/toiawase/`, `/here/map/`, or print and PDF pages |
| goodroom | `https://www.goodrooms.jp/search?pref=8113&max=150000&layout=1LDK,2K,2DK,2LDK`, then `/tokyo/detail/001/{id}/` | `pref=8113` is Tokyo, `max` the rent limit. Preview picture on every detail page |
| CHINTAI | `https://www.chintai.net/list/area/tokyo/{ward}/?m=5&m=6&m=7&m=8&m=9&m=A&ct=200&cd=1&kj=KB&p={n}` | About 20 buildings a page. `m`: 1 1R, 2 1K, 3 1DK, 4 1LDK, 5 2K, 6 2DK, 7 2LDK, 8 3K, 9 3DK, A 3LDK. `cf` and `ct`: least and most rent in ¥1,000. `cd`: 1 fees included, 2 no key money, 3 no deposit. `kj`: KB two people, K9 foreign students, H7 furnished, H8 renovated, K1 move in now, KA no fixed-term leases. `sf` and `st` size, `cn` age, `j` walk. Some rooms sit behind "残りN件", which loads through `/api/` and was not opened |
| | `https://www.chintai.net/detail/bk/{id}/` | Opening date, lease, guarantor and other fees, the agent, the update date and the next one. An id of 28 digits is an Able flat: join digits 1–9, 19–24 and 26–28 to get Able's own number. `0000000940000000007488520020` becomes `000000094748852020` |
| R-Store | `https://www.r-store.jp/search/?sb_purpose1[]=R&sb_kodawari_category[]=ルームシェア可&sb_c[]={ward code}&sort_key=3&view_num=100&page={n}` | Encode the brackets and Japanese. Repeat `sb_c[]` per ward. Taken flats are marked |
| | `https://www.r-store.jp/chintai/room/{id}` | Fees, contract length, estimated move-in cost, last-updated date |
| Oakhouse | `https://www.oakhouse.jp/house/{id}` and `/apartment/{id}`, listed in its sitemap | List pages are empty without scripts; the detail pages are plain HTML |
| COURI | `https://couri-s.com/house/{name}/`, listed in its sitemap | Dated room tables |
| BeGood | `https://bgj.co.jp/area-search?rtype_share=1&area[]={ward in Japanese}&pagination={n}` | Nine houses a page |
| | `https://bgj.co.jp/houses/rooms-information/?building_id={id}` | Column names only in the header row. 募集中 means free, or opening on the date shown. Its price is for short stays |
| Come on UP | `https://www.comeonup-house.com/houselist/{name}` | Rents sit behind a button; sizes are in tatami |
| april moon | `https://aprilmoon.tokyo/our-houses/`, then `?viewer=rooms` on a house | States who each room is for (性別) |
| Apartment Japan | `https://apartment-japan.com/building_json?room_type=LDK&bed_room_min=2&price_max={yen}&south=…&west=…&north=…&east=…&limit=30&offset=0` | Prices change with `/room/{id}?term={months}`. Always ask for the person's own stay |
| SUUMO, HOME'S, GaijinPot | From the owner's address bar (section 9, item 2) | I could not open these, so no format is given here |

**Tokyo Sharehouse areas:** 1 Ikebukuro, Otsuka · 2 Shinjuku, Yoyogi, Takadanobaba · 3 Shibuya, Ebisu, Meguro · 4 Shinagawa, Osaki · 5 Korakuen, Ochanomizu, Iidabashi · 6 Roppongi, Mita · 7 Tamachi, Kachidoki · 8 Tokyo, Ginza, Nihonbashi · 9 Ueno, Asakusa, Akihabara · 10 Tabata, Nippori, Kita-Senju · 163 Sangenjaya · 164 Nakameguro, Jiyugaoka · 175 Akabane, Jujo, Oji · 178 Nerima, Ekoda · 179 Itabashi · 185 Kichijoji, Mitaka · 186 Koenji, Ogikubo · 187 Nakano · 191 Shimokitazawa, Meidaimae · 197 Skytree, Kinshicho · 201 Monzen-Nakacho, Toyosu. The site has about 50; the rest are further out.
