# Running Matchi's home search

What to do, in plain words. Every setting named here is described in
[`.env.example`](../.env.example).

## Before you type anything

Run commands from the top of the repository. Database commands use `$DB`:

```bash
export DB=postgresql://tokyo:tokyo@localhost:5432/tokyo   # your own computer
# For the live database, take the direct address from the host's console instead.
```

**Look at which database you are on before changing anything.** `.env` may name
the live one.

```bash
psql "$DB" -c "SELECT current_database(), inet_server_addr()"
```

SQL below is typed into `psql "$DB"`. To try a change without keeping it, type
`BEGIN;` first and `ROLLBACK;` after.

## The three programs

| Program | What it does                                             | Where it runs                                    |
| ------- | -------------------------------------------------------- | ------------------------------------------------ |
| API     | answers the site                                         | Vercel, or your computer                         |
| Site    | what people see                                          | Vercel, or your computer                         |
| Worker  | reads listing sites, checks rooms, sends alerts and mail | your computer, or any host that runs a container |

## Start and stop

On your computer:

```bash
pnpm install
pnpm --filter @tokyo/shared build   # again after any change to shared/
pnpm db:migrate                     # pnpm db:migrate --dry-run only lists what would run
pnpm dev:api                        # http://localhost:4000
pnpm dev:web                        # http://localhost:3000
pnpm worker:dev                     # the worker, until you stop it
pnpm worker:dev --once              # or: do what is due, then stop
```

Stop each with Ctrl-C. The worker first finishes the jobs in hand; a second
Ctrl-C quits at once, and those jobs run again at the next start. Only one
worker works on a database at a time; a second one waits.

The worker refuses a database that is not on its computer unless
`WORKER_REMOTE_DATABASE=1`, and refuses a pooled address.

Is it alive?

```bash
curl http://localhost:4000/health          # API: "ok", or "degraded" if the database is unreachable
curl http://127.0.0.1:8790/health          # worker (not while running with --once)
curl http://localhost:4000/v1/data-status  # when each data import last ran
```

In production the site and the API are Vercel projects: they start when
deployed. To stop them, pause the project in Vercel's dashboard. The worker's
container is built by `worker/Dockerfile`, the same way CI builds it.

A changed setting takes effect only after the API and the site are redeployed
and the worker is restarted. A change in the database takes effect at once.

## What runs by itself

Times are Tokyo time. The worker makes up one missed run when it starts again.

| Job                              | When                                | What it does                                             |
| -------------------------------- | ----------------------------------- | -------------------------------------------------------- |
| `crawl_source`                   | 03:00, 09:00, 15:00, 21:00          | reads every source that is on                            |
| `forget_expired`                 | hourly                              | deletes homes that may only be kept for a day            |
| `tie_homes`                      | 03:40                               | ties adverts for the same home together                  |
| `learn_fees`                     | 04:10                               | learns typical fees                                      |
| `score_bait`                     | every 2 minutes, when there is news | flags adverts that look like bait                        |
| `send_notification`              | every 10 minutes                    | sends alerts                                             |
| `watch_look`                     | every 15 minutes, 07:00 to 18:45    | looks for people who watch their picks                   |
| `read_alert_mail`, `read_reply`  | hourly                              | retries mail that was not read                           |
| cleanup (Vercel, not the worker) | 12:00                               | deletes old anonymous conversations; needs `CRON_SECRET` |

Jobs that failed:

```sql
SELECT task_identifier, attempts, max_attempts, run_at, left(last_error, 120)
FROM graphile_worker.jobs WHERE last_error IS NOT NULL ORDER BY run_at DESC LIMIT 20;
```

Worth a look once a day: `pnpm report:homes` (freshness, checks, alerts) and
`pnpm cost:homes` (money). Both only read. `cost:homes` needs `--allow-remote`
for the live database.

## Sources

```sql
SELECT source_id, kind, door, permission, enabled, paused_until
FROM public.listing_sources ORDER BY 1;
```

`pnpm worker:once --register-sources` adds the known sites, all switched off
(local database only). Switch one on only after reading its terms:
`UPDATE public.listing_sources SET enabled = true WHERE source_id = 'oakhouse';`
The database refuses a source whose terms were never read, and one that
reserves its rights without your dated go-ahead (`owner_ok_at`).

### A source paused itself

`paused_until` is in the future. Two causes, and the worker's log line says
which (`<source> paused: …` or `<source> paused until …`):

1. **The site refused us** (a block page, a login page, "too many requests",
   its robots.txt). The pause lasts one to thirty days. Do not lift it to push
   through. Open the site's terms and robots.txt; if they now say no, switch the
   source off.
2. **What was read looked wrong**: over 2% of rows failed the checks, or half
   the known rooms vanished. Nothing was closed. It lasts a day. Treat it as a
   broken reader (below).

Which pages failed:

```sql
SELECT url, read_at, rooms_found, rows_failed, ok FROM public.source_pages
WHERE source_id = 'oakhouse' AND (NOT ok OR rows_failed > 0) ORDER BY read_at DESC LIMIT 20;
```

To lift a pause once the cause is fixed:

```sql
UPDATE public.listing_sources SET paused_until = NULL WHERE source_id = 'oakhouse';
```

### A broken reader

1. The reader is one file, `shared/src/homes/sites/<source>.ts`. Save the page
   that fails into `data/private/pages/` (never commit it).
2. Fix the file, then check it:
   ```bash
   npx vitest run shared/src/homes/sites/sites.test.ts
   pnpm eval:reader        # compares saved pages with what you counted by hand
   pnpm --filter @tokyo/shared build
   ```
3. Try a few pages against a local database, where the source must be on and not
   paused. This opens the real website.
   ```bash
   pnpm worker:once --source oakhouse --max-pages 3
   ```
4. Restart the worker (or redeploy it), lift the pause, and make it read every
   page again. Without the first line it skips pages the site says are unchanged,
   for up to a week:
   ```sql
   DELETE FROM public.source_pages WHERE source_id = 'oakhouse';
   SELECT graphile_worker.add_job('crawl_source',
     json_build_object('v', 1, 'sourceId', 'oakhouse',
       'startedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
     queue_name := 'site:oakhouse', job_key := 'crawl:oakhouse', priority := 3);
   ```

If the site really has far fewer rooms than before (not a reader fault), run it
once by hand with `--accept-drop`.

### A wrong price

1. Find what is stored, using the address on the home's card:
   ```sql
   SELECT h.source_id, r.room_id, r.label, r.rent_yen, r.fees, r.last_seen_at
   FROM public.rooms r JOIN public.houses h USING (house_id) WHERE h.url = 'https://…';
   ```
2. Open the advert yourself. If the advert changed, the next crawl corrects it.
3. If the advert is right and we read it wrong, **switch the source off first**
   (`UPDATE public.listing_sources SET enabled = false WHERE source_id = '…';`).
   Its homes disappear within seconds. Fix the reader, switch it on, and read
   again as above.

Editing a price by hand does not last: the next read overwrites it.

## Taking something down on request

**A whole source.** Switch it off. Its homes stop showing within seconds, it is
never read again, and `--register-sources` leaves it off:

```sql
UPDATE public.listing_sources SET enabled = false WHERE source_id = 'SOURCE';
```

To delete what was stored as well:

```sql
BEGIN;
UPDATE public.houses SET duplicate_of = NULL WHERE duplicate_of IN
  (SELECT house_id FROM public.houses WHERE source_id = 'SOURCE');
UPDATE public.rooms SET twin_of = NULL WHERE twin_of IN
  (SELECT r.room_id FROM public.rooms r JOIN public.houses h USING (house_id)
   WHERE h.source_id = 'SOURCE');
DELETE FROM public.houses WHERE source_id = 'SOURCE';
DELETE FROM public.source_pages WHERE source_id = 'SOURCE';
DELETE FROM public.operator_contacts WHERE source_id = 'SOURCE';
-- Copies people handed over themselves, by the site's address:
DELETE FROM public.member_homes WHERE source_url LIKE 'https://www.example.com/%';
COMMIT;
```

**One home.** Block its address. What is stored of it is removed, and no crawl,
look, feed, mail or extension page stores it again.

```sh
pnpm homes:block 'https://…/house/12' --reason "the operator asked" --by "operator"
pnpm homes:block --list
pnpm homes:block --undo 'https://…/house/12'
```

Give a room's own address to block one room, or add `--room 101` for a room with
no page of its own. It runs against a local database only; add `--allow-remote`
for the live one. Do not put personal details in `--reason` or `--by`.

Saved homes, watches and messages about it say it is no longer listed. After
`--undo` it returns when its source next reads it.

- The same home advertised elsewhere is another address. The command lists the
  ones it knows about; block each.
- In a share house, one room's photos are kept with the house, so blocking one
  room removes only its preview picture. Block the house if the pictures must go.
- A room with no number and no page of its own may be read as a new room if its
  size or layout changes. Block the house if that matters.

**A person's own data.** They can export or delete it on their account page.

## Switching sending, replies, billing and the mail door

Sending, reply reading and billing each need **two locks**: the setting, and a
row in `legal_clearances` saying who gave the opinion and when. Either one
missing means off. The mail door has only its setting.

| Feature           | Setting (API and worker)     | Row                                              |
| ----------------- | ---------------------------- | ------------------------------------------------ |
| Sending inquiries | `INQUIRY_SEND_ENABLED`       | `inquiry_send`, and reply reading must be on too |
| Reading replies   | `REPLY_READING_ENABLED`      | `reply_reading`                                  |
| Selling plans     | `BILLING_ENABLED` (site too) | `billing`                                        |
| Mail door         | `MAIL_DOOR_ENABLED`          | none                                             |

On: set the setting, redeploy and restart, then add the row.

```sql
INSERT INTO public.legal_clearances (feature, opinion, opinion_date)
VALUES ('billing', 'who wrote it and where it is filed', '2027-01-15')
ON CONFLICT (feature) DO UPDATE
SET opinion = excluded.opinion, opinion_date = excluded.opinion_date, recorded_at = now();
```

Off, at once and without a deploy:

```sql
DELETE FROM public.legal_clearances WHERE feature = 'billing';
```

**Turning billing off opens home search to everyone**, unless
`HOMES_BY_GRANT=1`, which limits it to accounts you grant by hand. Keep the three
Stripe settings while anybody still pays, so they can cancel.

`CARD_PHOTOS=preview` needs a row too (`card_photos`). Without it photos stay
off and the API says so in one line at start. It is read only at start, so
restart the API after adding or deleting the row.

The other switches: `HOMES_ENABLED` (all of home search), `LIVE_LOOK_ENABLED`,
`WATCH_LOOKS_ENABLED`, `ALERTS_ENABLED`, `ACCOUNTS_ENABLED`, `EXTENSION_ENABLED`,
`PASTE_ENABLED`, `TASTE_ENABLED`.

## Rolling back

- **API and site:** in Vercel's dashboard, promote the previous deployment.
- **Worker:** check out the previous version, `pnpm install`,
  `pnpm --filter @tokyo/shared build`, restart.
- **Database:** migrations only go forward. To undo one, restore a backup taken
  before it. So take a backup before every migration.
- **One feature misbehaving:** switch its setting off instead. It is quicker.

## Backups and restore

```bash
pg_dump "$DB" --format=custom --no-owner --no-privileges -f matchi-$(date +%F).dump
```

Restore into a **new, empty** database, check it, then point the settings at it:

```bash
createdb -h localhost -U tokyo matchi_restored
pg_restore --no-owner --no-privileges \
  -d postgresql://tokyo:tokyo@localhost:5432/matchi_restored matchi-YYYY-MM-DD.dump
```

`pg_dump` must be at least as new as the server (see the README). A dump holds
people's email addresses and conversations: keep it encrypted, away from the
repository, and delete old ones. After a restore, delete again any account or
home removed since the backup, and compare subscriptions with Stripe.

The host (Neon) also keeps its own history; how far back depends on the plan, so
check it in the console before you rely on it. Try a restore once before launch.

## Replacing a key

Make the new one, set it everywhere the old one was, redeploy and restart, then
delete the old one at the provider.

| Setting                                                                     | Where                    | What replacing it breaks                               |
| --------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------ |
| `AGENT_MODEL_API_KEY`                                                       | API, worker              | nothing                                                |
| Database password (`DATABASE_URL`)                                          | API, worker, your `.env` | nothing once all are updated                           |
| `AUTH_SECRET` (`openssl rand -base64 32`)                                   | API                      | everyone is signed out                                 |
| `CRON_SECRET`                                                               | API                      | nothing                                                |
| `WORKER_SECRET`                                                             | API and worker together  | nothing                                                |
| `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`                                   | API, worker              | nothing                                                |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`                                | API                      | nothing                                                |
| `GOOGLE_CLIENT_SECRET`                                                      | API                      | nothing                                                |
| `VAPID_*` (`pnpm --filter @tokyo/worker exec web-push generate-vapid-keys`) | API, worker, site        | every browser alert ends; people must allow them again |
| `BOT_SIGNING_KEY` (command in `.env.example`)                               | API, worker, site        | sites that noted the old key must see the new one      |

A key that leaked: replace it first, then look at the provider's usage.

## When the model provider fails

- A request that gets no answer, a server error or "too many requests" is tried
  once more. Then, or at once for any other refusal, the person reads
  "The guide is unavailable right now" or "took too long"; the page's direct
  controls still work, and homes still rank.
- Picture reading and wish checks return nothing and the rest carries on.
- A long outage: empty `AGENT_MODEL_API_KEY` and redeploy (no requests are made),
  or point `AGENT_MODEL_BASE_URL`, `AGENT_MODEL` and the key at another
  OpenAI-compatible provider, update the two prices, and try a few turns.

## Cost alarms

**Nothing sends an alarm.** Set these before launch:

1. A spending limit and email warning at the model provider.
2. `AGENT_DAILY_TOKEN_BUDGET`. Unset means chat has **no daily limit**.
3. `AGENT_YEN_PER_MTOK_INPUT` and `_OUTPUT`, or yen can't be known.
4. `VISION_DAILY_YEN` and `VISION_MONTHLY_YEN` for pictures and wishes.

Then look at `pnpm cost:homes` daily. When the daily budget is used up, chat
says so until the next day (09:00 Tokyo); ranking and filtering carry on.

## Speed under load

Measured December 2026 on an M5 Mac, with 20,000 homes, 104,540 rooms and a
stand-in model that takes 3 seconds a call. "Our time" is a turn less its two
model calls; the plan allows 500 ms at p95.

|                                                                                   | Our time, p50 / p95 |
| --------------------------------------------------------------------------------- | ------------------- |
| A message, alone                                                                  | 317 / 352 ms        |
| The first message on an instance that has never seen the conversation or its page | 531 / 567 ms        |
| Messages arriving at 0.2 a second                                                 | 335 / 460 ms        |
| At 0.3 a second                                                                   | 327 / 544 ms        |

**What one instance takes.** Ranking the homes holds the one processor for about
a quarter of a second, and nobody else is served meanwhile. Two messages that
land together are what breaks the limit, long before the processor is full. So
one instance is meant to take **0.2 turns a second**; it still works at up to
about 1.8, only slower.

**200 turns at once.** A turn lasts 6.3 s, so that is 200 / 6.3 = 32 turns a
second. At 0.2 each it takes about 160 instances to stay inside the limit. At half a
second of processor a turn, 18 processors would do the work if none ever stood
idle. The gap is waiting in line: several processors behind one line would close
most of it, and today each process has a line of its own. If the platform lets
you choose, send a request to the instance with the fewest under way.

**When too many come.** `AGENT_TURNS_WORKING`, `AGENT_TURNS_OPEN` and
`AGENT_TURN_WAIT_MS` (in `.env.example`) say how many turns an instance takes on.
Anyone else waits up to two seconds, then gets a 503 with the code `BUSY` and
`Retry-After`, before anything is read or spent, and the page asks them to try
again. Of 200 sent to one instance at once, 12 went through and 188 were told to
come back; none failed or broke off. Many 503s mean you need more instances.
Raising `AGENT_TURNS_OPEN` lets more in and makes everyone slower: with 60
seconds a turn, stay below about 60.

To measure again, make a throwaway database from your local one (no accounts or
homes are copied) and run the test. It takes about twelve minutes and spends nothing.

```bash
createdb -h localhost -U tokyo matchi_load_test
pg_dump postgresql://tokyo:tokyo@localhost:5432/tokyo --no-owner --no-privileges \
  --exclude-schema=graphile_worker --exclude-table-data='auth.*' \
  $(for t in houses rooms house_photos room_changes availability_checks listing_sources \
    source_pages source_fee_priors operator_contacts member_homes agent_sessions agent_events \
    agent_usage session_outcomes usage_ledger entitlements subscriptions billing_events \
    notifications alert_preferences push_subscriptions watches live_looks memories \
    memory_recalls inquiries inquiry_messages mail_doors mail_door_mails taste_uploads \
    wish_answers locality_sample_walk_pois; do echo --exclude-table-data=public.$t; done) \
  | psql -q postgresql://tokyo:tokyo@localhost:5432/matchi_load_test
DATABASE_URL=postgresql://tokyo:tokyo@localhost:5432/matchi_load_test pnpm load:homes
dropdb -h localhost -U tokyo matchi_load_test
```

`--users`, `--rate`, `--turns`, `--houses`, `--model-ms` and `--port` change the run, and
`--only alone`, `--only rate` or `--only burst` does one part of it; `--logs`
shows the API's errors.

## Check before launch

- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test` pass; `pnpm check:private` on the
      computer that has the word list.
- [ ] `pnpm load:homes` passes, and there are instances enough for the turns you
      expect ("What one instance takes" above).
- [ ] API: `NODE_ENV=production`, `CORS_ORIGIN` the site's exact address,
      `TRUST_PROXY=true` behind a proxy, `HOMES_SAMPLE=0`, `CARD_PHOTOS` not
      `owner`, `CRON_SECRET` set, the pooled database address.
- [ ] Worker: the direct database address, `WORKER_REMOTE_DATABASE=1`, and the
      same `WORKER_SECRET` as the API if they are on different computers.
- [ ] Model prices, the daily token budget and the provider's spending limit set.
- [ ] A rate-limit rule for `/v1/*` in Vercel's firewall.
- [ ] Every source that is on has terms read recently, and permission to use it
      commercially if anybody pays.
- [ ] A legal row for each locked feature that is on, and none for the others.
- [ ] Billing: `/plans` lists nothing missing, and a test-mode purchase and
      cancellation work.
- [ ] Email arrives from your domain, and unsubscribe works signed out.
- [ ] A backup restored once.
