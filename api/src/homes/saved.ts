// The homes a conversation keeps: the houses it watches, and the ones the person said they would
// ask about, with what changed since. The caller has already checked whose conversations these are.
import type { SavedHome, SavedHomesView, SavedState } from "@tokyo/shared";

import { rowsOf, type DbPool } from "../db.js";
import type { CardRef } from "./cards.js";
import { listMemberHomes, type MemberHome } from "./member-homes.js";
import type { HomesService } from "./service.js";

export type WhoseHomes = { sessionId: string } | { accountId: string };

interface Judged {
  id: string;
  type: "choose_home" | "reject_home";
  house: string;
  room: string | null;
  at: string | null;
}
interface Watched {
  watchId: string;
  houseId: string | null;
  name: string | null;
  url: string;
  since: string;
}
interface Conversation {
  id: string;
  title: string | null;
  judged: Judged[];
  watched: Watched[];
}

const conversationsSql = (column: "id" | "account_id"): string => `
  SELECT s.id, s.title,
    (SELECT coalesce(json_agg(json_build_object('id', e->>'id', 'type', e->>'type',
        'house', coalesce(e#>>'{chosen,house}', e#>>'{home,house}'), 'room', e#>>'{chosen,room}',
        'at', e->>'at') ORDER BY n), '[]')
     FROM jsonb_array_elements(coalesce(s.state->'evidence', '[]')) WITH ORDINALITY AS x (e, n)
     WHERE e->>'type' IN ('choose_home', 'reject_home')) AS judged,
    (SELECT coalesce(json_agg(json_build_object('watchId', w.watch_id::text,
        'houseId', coalesce(h.house_id, (SELECT w.house_id FROM public.blocked_homes b
          WHERE w.house_id::text = ANY(b.removed) LIMIT 1))::text, 'name', w.name, 'url', w.url, 'since', w.created_at)
        ORDER BY w.watch_id DESC), '[]')
     FROM public.watches w LEFT JOIN public.houses h
       ON h.source_id = w.source_id AND h.source_key = w.source_key
       AND (h.expires_at IS NULL OR h.expires_at > now())
     WHERE w.session_id = s.id AND w.kind = 'house') AS watched
  FROM public.agent_sessions s WHERE s.${column} = $1::uuid ORDER BY s.updated_at DESC, s.id`;

// One room, or every room of the house, as it was then and as it is now.
const STATES_SQL = `
  SELECT asked.n::int AS n,
    (count(*) FILTER (WHERE was.status = 'open'))::int AS "openThen",
    min(was.rent_yen) FILTER (WHERE was.status = 'open') AS "rentThen",
    (count(*) FILTER (WHERE is_now.open))::int AS "openNow",
    min(r.rent_yen) FILTER (WHERE is_now.open) AS "rentNow"
  FROM unnest($1::bigint[], $2::bigint[], $3::timestamptz[]) WITH ORDINALITY
    AS asked (house_id, room_id, since, n)
  JOIN public.rooms r ON r.house_id = asked.house_id
    AND (asked.room_id IS NULL OR r.room_id = asked.room_id)
  CROSS JOIN LATERAL (SELECT r.status = 'open' AND (r.check_result IS DISTINCT FROM 'closed'
    OR r.checked_at < r.last_seen_at) AS open) is_now
  LEFT JOIN LATERAL (
    SELECT c.status, c.rent_yen FROM public.room_changes c
    WHERE c.room_id = r.room_id AND c.at <= asked.since ORDER BY c.at DESC LIMIT 1
  ) was ON true
  GROUP BY asked.n`;

interface StateRow {
  n: number;
  openThen: number;
  rentThen: number | null;
  openNow: number;
  rentNow: number | null;
}

type Kept = Omit<SavedHome, "card" | "was" | "now"> & { roomId: string | null };

// The last answer about a home is the one that counts.
function chosenIn(judged: readonly Judged[]): Map<string, Judged[]> {
  const chosen = new Map<string, Judged[]>();
  for (const answer of judged) {
    if (answer.type === "reject_home") chosen.delete(answer.house);
    else chosen.set(answer.house, [...(chosen.get(answer.house) ?? []), answer]);
  }
  return chosen;
}

const earliest = (times: readonly (string | null)[]): string | null =>
  times.reduce((a, b) => (a !== null && b !== null && Date.parse(a) <= Date.parse(b) ? a : b));

function keptIn({ id, title, judged, watched }: Conversation): Kept[] {
  const chosen = chosenIn(judged);
  const base = { sessionId: id, conversation: title };
  const watches = watched.map((watch): Kept => {
    const choices = watch.houseId === null ? [] : (chosen.get(watch.houseId) ?? []);
    if (watch.houseId !== null) chosen.delete(watch.houseId);
    return { ...base, ...watch, roomId: null, choiceIds: choices.map((choice) => choice.id) };
  });
  const choices = [...chosen].map(([houseId, answers]): Kept => ({
    ...base,
    houseId,
    roomId: answers.at(-1)!.room,
    watchId: null,
    choiceIds: answers.map((answer) => answer.id),
    name: null,
    url: null,
    since: earliest(answers.map((answer) => answer.at)),
  }));
  return [...watches, ...choices.reverse()];
}

const isStored = (houseId: string | null): houseId is string =>
  houseId !== null && /^\d{1,18}$/.test(houseId);

async function statesOf(pool: DbPool, kept: readonly Kept[]): Promise<Map<Kept, StateRow>> {
  const stored = kept.filter((home) => isStored(home.houseId));
  if (stored.length === 0) return new Map();
  const rows = await rowsOf<StateRow>(pool, STATES_SQL, [
    stored.map((home) => home.houseId),
    stored.map((home) => (isStored(home.roomId) ? home.roomId : null)),
    stored.map((home) => home.since),
  ]);
  return new Map(rows.map((row) => [stored[row.n - 1]!, row]));
}

// Matchi never looks at a handed-over home again, so all it has is the page as it was.
function stateNow(row: StateRow | undefined, own: MemberHome | undefined): SavedState | null {
  if (row) return { open: row.openNow, rentYen: row.rentNow };
  return own ? { open: own.room.status === "open" ? 1 : 0, rentYen: own.room.rentYen } : null;
}

const UNLISTED = "No longer listed";

// Which of these were taken down on request: house ids, and "room:" ids for a single room.
async function takenDown(pool: DbPool, kept: readonly Kept[]): Promise<Set<string>> {
  const ids = kept.flatMap(({ houseId, roomId }) =>
    [houseId, roomId && `room:${roomId}`].filter((id) => id !== null),
  );
  const rows = await rowsOf<{ id: string }>(
    pool,
    `SELECT DISTINCT id FROM public.blocked_homes b, unnest(b.removed) AS id
     WHERE id = ANY($1::text[])`,
    [ids],
  );
  return new Set(rows.map((row) => row.id));
}

export async function savedHomes(
  pool: DbPool,
  homes: HomesService,
  whose: WhoseHomes,
): Promise<SavedHomesView> {
  const [column, value] =
    "accountId" in whose
      ? (["account_id", whose.accountId] as const)
      : (["id", whose.sessionId] as const);
  const conversations = await rowsOf<Conversation>(pool, conversationsSql(column), [value]);
  const kept = conversations.flatMap(keptIn);
  if (kept.length === 0) return { homes: [], forgotten: 0 };

  const withOwn = kept.filter((home) => home.houseId?.startsWith("m:"));
  const found = (
    await Promise.all(
      [...new Set(withOwn.map((home) => home.sessionId))].map((id) => listMemberHomes(pool, id)),
    )
  ).flat();
  const refs = kept.flatMap(({ houseId, roomId }): CardRef[] =>
    houseId === null ? [] : [{ houseId, roomId }],
  );
  const [cards, states, unlisted] = await Promise.all([
    homes.saved(refs, found),
    statesOf(pool, kept),
    takenDown(pool, kept),
  ]);

  const shown = kept.map((home): SavedHome => {
    const { roomId, ...rest } = home;
    const card = cards.find(
      (one) => one.houseId === home.houseId && (roomId === null || one.roomId === roomId),
    );
    // Without a card the home may not be shown now, so neither may what it costs.
    const gone = { ...rest, card: null, was: null, now: null };
    const isUnlisted = unlisted.has(home.houseId ?? "") || unlisted.has(`room:${roomId}`);
    if (!card && isUnlisted) return { ...gone, name: UNLISTED, url: null };
    if (!card) return gone;
    const row = states.get(home);
    const was = row && home.since ? { open: row.openThen, rentYen: row.rentThen } : null;
    const now = stateNow(
      row,
      found.find((one) => one.house.houseId === home.houseId),
    );
    return { ...rest, name: card.name, url: card.sourceUrl || home.url, card, was, now };
  });
  const homesLeft = shown.filter(
    (home) => home.card !== null || home.url !== null || home.name === UNLISTED,
  );
  return { homes: homesLeft, forgotten: shown.length - homesLeft.length };
}
