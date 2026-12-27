import {
  EvidenceSchema,
  HomeWantsSchema,
  LimitSchema,
  SessionStateSchema,
  isAboutResidents,
} from "@tokyo/shared";
import type {
  Engine,
  FactKey,
  HomeWants,
  Limit,
  LoggedEvidence,
  Profile,
  SessionState,
  Wish,
} from "@tokyo/shared";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

import type { DbPool } from "../db.js";
import { rowsOf } from "../db.js";
import { omit } from "../lib/omit.js";
import type { AgentSession } from "./session.js";

export type MemoryItem =
  { kind: "evidence"; evidence: LoggedEvidence } | { kind: "profile"; profile: Partial<Profile> };

export interface Memory {
  id: string;
  item: MemoryItem;
  sourceSession: string | null;
  createdAt: string;
}

// What an account taught Matchi, kept across conversations in public.memories. Both calls that
// take a conversation expect one this account owns.
export interface Memories {
  // Puts memories into a conversation that has just begun, with ids m_<memory id>. Changes only
  // the object it is given: the caller saves it.
  recall(accountId: string, session: AgentSession): Promise<void>;
  // Keeps what a conversation holds now. For after it is claimed and after each saved change;
  // calling it again adds nothing, and recalled items are not kept twice.
  keep(accountId: string, session: AgentSession): Promise<void>;
  // Newest first, for the page and for the export.
  list(accountId: string): Promise<Memory[]>;
  // Also takes it out of the account's open conversations. False when it is not this account's.
  forget(accountId: string, memoryId: string): Promise<boolean>;
}

const RECALL_LIMIT = 60;
// Every new answer weighs all earlier ones again. Past about ten the engine also has to draw new
// samples each time, which on 937 areas makes three answers in one turn a second slower or more.
const RECALLED_ANSWERS = 10;
const OLD_AFTER_MS = 180 * 86_400_000;
const RECALLED = "m_";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Belongs to one search (rooms, stay, move-in), or says something about who will live there.
const NOT_KEPT: ReadonlySet<FactKey> = new Set<FactKey>([
  "bedrooms",
  "move_in_now",
  "monthly_ok",
  "fixed_term",
  "friends_may_share",
  "two_people_ok",
  "couples_ok",
  "children_ok",
  "students_ok",
  "older_people_ok",
  "foreigners_ok",
  "women_only",
  "men_only",
  "min_age",
  "max_age",
]);

// One lasting fact of a profile. Destinations, places, dates, stay, layout, home type, move-in
// money and the group moving are what one search is for, so none of them is here.
export type Trait =
  | { name: "budget" | "maxDeposit" | "maxKeyMoney"; limit: Limit }
  | { name: "asCheapAsPossible" }
  | { name: "wish"; wish: Wish }
  | { name: "openWish"; text: string };

const traitKey = (trait: Trait): string => {
  if (trait.name === "wish") return `profile:wish:${trait.wish.fact}`;
  if (trait.name === "openWish") return `profile:openWish:${trait.text}`;
  return `profile:${trait.name}`;
};

export function traitsOf({ budget, home }: Partial<Profile>): Trait[] {
  const traits: Trait[] = [];
  if (budget) traits.push({ name: "budget", limit: budget });
  if (home?.maxDeposit) traits.push({ name: "maxDeposit", limit: home.maxDeposit });
  if (home?.maxKeyMoney) traits.push({ name: "maxKeyMoney", limit: home.maxKeyMoney });
  if (home?.asCheapAsPossible) traits.push({ name: "asCheapAsPossible" });
  for (const wish of home?.wishes ?? []) traits.push({ name: "wish", wish });
  for (const text of home?.openWishes ?? []) traits.push({ name: "openWish", text });
  return traits;
}

function profileOf(trait: Trait): Partial<Profile> {
  const home = (wants: Partial<HomeWants>): Partial<Profile> => ({
    home: { types: [], ...wants },
  });
  switch (trait.name) {
    case "budget":
      return { budget: trait.limit };
    case "maxDeposit":
    case "maxKeyMoney":
      return home({ [trait.name]: trait.limit });
    case "asCheapAsPossible":
      return home({ asCheapAsPossible: true });
    case "wish":
      return home({ wishes: [trait.wish] });
    case "openWish":
      return home({ openWishes: [trait.text] });
  }
}

const StoredSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("evidence"), evidence: EvidenceSchema }),
  z.object({
    kind: z.literal("profile"),
    profile: z
      .object({ budget: LimitSchema.optional(), home: HomeWantsSchema.optional() })
      .strict(),
  }),
]);

// Null for a row this version cannot read.
export function readItem(raw: unknown): MemoryItem | null {
  const parsed = StoredSchema.safeParse(raw);
  if (!parsed.success) return null;
  if (parsed.data.kind === "profile") {
    return traitsOf(parsed.data.profile).length === 1 ? parsed.data : null;
  }
  const { evidence } = parsed.data;
  return evidence.id === undefined
    ? null
    : { kind: "evidence", evidence: evidence as LoggedEvidence };
}

const sorted = (ids: readonly string[]): string => [...ids].sort().join(",");

// What an item speaks about. Of two on one subject, the newer stands.
function subjectsOf(item: MemoryItem): string[] {
  if (item.kind === "profile") return traitsOf(item.profile).map(traitKey);
  const e = item.evidence;
  switch (e.type) {
    case "like_area":
    case "dislike_area":
    case "viewed_area":
      return [`area:${e.area}`];
    case "direction":
    case "magnitude":
      return [`${e.type}:${e.feature}`];
    case "no_preference":
      return [`direction:${e.feature}`, `magnitude:${e.feature}`];
    case "style_word":
      return [`word:${e.word}`];
    case "compare_importance":
      return [`compare:${sorted([e.more, e.less])}`];
    case "prefer_area":
      return [`prefer:${sorted([e.a, e.b])}`];
    case "pick_from_set":
      return [`pick:${sorted(e.set)}`];
    case "reject_area":
      return [`reject:${e.rejected}:${sorted(e.set)}`];
    case "rank_areas":
      return [`rank:${sorted(e.ranked)}`];
    case "time_tradeoff":
      return [`time:${String(e.yen)}:${String(e.minutes)}`];
    case "amenity_tradeoff":
      return [`amenity:${e.feature}:${String(e.yen)}`];
    case "household":
      return ["household"];
    case "choose_home":
      return [`choose:${e.chosen.house}:${sorted(e.over.map((h) => h.house))}`];
    case "reject_home":
      return [`home:${e.home.house}:${String(e.home.room)}`];
    case "pick_style":
      return [`photos:${sorted([...e.chosen, ...e.rejected].map((ref) => ref.photo))}`];
  }
}

const value = (item: MemoryItem): unknown =>
  item.kind === "profile" ? item.profile : omit(item.evidence, ["id", "answersQuestion"]);

const isSameValue = (a: MemoryItem, b: MemoryItem): boolean =>
  isDeepStrictEqual(value(a), value(b));

// The same statement, however firmly it was put: what forgetting takes away.
function claim(item: MemoryItem): unknown {
  if (item.kind === "evidence") {
    return omit(item.evidence, ["id", "answersQuestion", "strength", "quote", "source"]);
  }
  const [trait] = traitsOf(item.profile);
  if (trait?.name === "wish") {
    const { fact, strength, min, max } = trait.wish;
    return [traitKey(trait), fact, strength === "avoid", min, max];
  }
  if (trait && "limit" in trait) return [trait.name, trait.limit.value];
  return item.profile;
}

const isSameClaim = (a: MemoryItem, b: MemoryItem): boolean =>
  isDeepStrictEqual(claim(a), claim(b));

interface Held {
  key: string;
  item: MemoryItem;
}

const heldTrait = (trait: Trait): Held => ({
  key: traitKey(trait),
  item: { kind: "profile", profile: profileOf(trait) },
});

// Money and size said for a group are not what one person would pay or need later.
function isLasting(trait: Trait, people: number): boolean {
  if (trait.name === "openWish") return !isAboutResidents(trait.text);
  if (trait.name === "wish") {
    return !NOT_KEPT.has(trait.wish.fact) && (people === 1 || trait.wish.fact !== "size_sqm");
  }
  return trait.name === "asCheapAsPossible" || people === 1;
}

// Only what the person said or chose: nothing Matchi inferred, nothing about who lives in a home.
function lastingEvidence(item: LoggedEvidence, profile: Profile): LoggedEvidence | null {
  if (item.source === "implicit" || item.type === "viewed_area") return null;
  if (item.type === "household") return null;
  if (item.type === "style_word" && isAboutResidents(item.word)) return null;
  let kept = omit(item, ["answersQuestion"]) as LoggedEvidence;
  if (kept.quote !== undefined && isAboutResidents(kept.quote)) {
    kept = omit(kept, ["quote"]) as LoggedEvidence;
  }
  if (kept.type !== "time_tradeoff" || kept.tripsPerWeek !== undefined) return kept;
  // Without it the answer cannot be replayed where there is no destination.
  const trips = profile.anchors[0]?.tripsPerWeek;
  return trips === undefined ? null : { ...kept, tripsPerWeek: trips };
}

function heldBy({ profile, evidence }: SessionState): Held[] {
  const people = profile.home?.party?.people ?? 1;
  const traits = traitsOf(profile).filter((trait) => isLasting(trait, people));
  const said = (evidence as LoggedEvidence[]).flatMap((logged) => {
    const item = lastingEvidence(logged, profile);
    return item ? [{ key: item.id, item: { kind: "evidence" as const, evidence: item } }] : [];
  });
  return [...traits.map(heldTrait), ...said];
}

export const withoutRememberedWords = (log: readonly LoggedEvidence[]): LoggedEvidence[] =>
  log.map((item) =>
    item.id.startsWith(RECALLED) ? (omit(item, ["quote"]) as LoggedEvidence) : item,
  );

// Takes out of a conversation what has since been said otherwise there, so that nothing remembered
// outweighs it. For the caller to run before it saves.
export function dropOutdatedRecalls(engine: Engine): void {
  const log = engine.snapshot().evidence as LoggedEvidence[];
  const subjects = (evidence: LoggedEvidence) => subjectsOf({ kind: "evidence", evidence });
  const isRecalled = (item: LoggedEvidence) => item.id.startsWith(RECALLED);
  const spoken = new Set(log.filter((item) => !isRecalled(item)).flatMap(subjects));
  for (const item of log.filter(isRecalled)) {
    if (subjects(item).some((subject) => spoken.has(subject))) engine.removeEvidence(item.id);
  }
}

interface Row {
  memory_id: string;
  item: unknown;
  item_key: string;
  source_session: string | null;
  created_at: Date;
}

const newestFirst = (pool: DbPool, accountId: string): Promise<Row[]> =>
  rowsOf<Row>(
    pool,
    `SELECT memory_id, item, item_key, source_session, created_at FROM public.memories
     WHERE account_id = $1 ORDER BY created_at DESC, memory_id`,
    [accountId],
  );

const isOld = (row: Row): boolean => Date.now() - row.created_at.getTime() > OLD_AFTER_MS;

// Old limits and wishes still count, less firmly. Null when there is no less firm way to say it.
function softened(trait: Trait): Trait | null {
  if ("limit" in trait) return { ...trait, limit: { ...trait.limit, firm: false } };
  if (trait.name === "asCheapAsPossible") return null;
  if (trait.name !== "wish" || trait.wish.strength === "avoid") return trait;
  return { name: "wish", wish: { ...trait.wish, strength: "want" } };
}

interface Remembered {
  memoryId: string;
  item: MemoryItem;
  isOld: boolean;
}

// How much an answer says about the next search: what someone wants of any place, then which homes
// they chose, then what they thought of one area. Null for one that costs nothing to recall, as
// profile facts and taste do.
function tellingRank(item: MemoryItem): number | null {
  if (item.kind === "profile") return null;
  switch (item.evidence.type) {
    case "pick_style":
    case "style_word":
      return null;
    case "direction":
    case "magnitude":
    case "compare_importance":
    case "no_preference":
    case "time_tradeoff":
    case "amenity_tradeoff":
      return 0;
    case "choose_home":
    case "reject_home":
      return 1;
    default:
      return 2;
  }
}

// Keeps the order they came in: newest first.
function mostTelling(remembered: readonly Remembered[]): Remembered[] {
  const ranked = remembered.map((one) => ({ one, rank: tellingRank(one.item) }));
  const answers = ranked
    .filter(({ rank }) => rank !== null)
    .sort((a, b) => a.rank! - b.rank!)
    .slice(0, RECALLED_ANSWERS);
  const kept = new Set(answers.map(({ one }) => one));
  return remembered
    .filter((one) => kept.has(one) || tellingRank(one.item) === null)
    .slice(0, RECALL_LIMIT);
}

// The newest on each subject that the conversation has not spoken about itself.
function toRecall(rows: readonly Row[], state: SessionState): Remembered[] {
  const said = [
    ...traitsOf(state.profile).map(traitKey),
    ...(state.evidence as LoggedEvidence[]).flatMap((evidence) =>
      subjectsOf({ kind: "evidence", evidence }),
    ),
  ];
  const taken = new Set(said);
  const chosen: Remembered[] = [];
  for (const row of rows) {
    const item = readItem(row.item);
    if (item === null) continue;
    const subjects = subjectsOf(item);
    if (subjects.some((subject) => taken.has(subject))) continue;
    for (const subject of subjects) taken.add(subject);
    chosen.push({ memoryId: row.memory_id, item, isOld: isOld(row) });
  }
  return mostTelling(chosen);
}

interface Recalled extends Held {
  memoryId: string;
}

function putTrait(profile: Profile, trait: Trait): void {
  if (trait.name === "budget") {
    profile.budget = trait.limit;
    return;
  }
  const home: HomeWants = { ...(profile.home ?? { types: [] }) };
  if (trait.name === "wish") home.wishes = [...(home.wishes ?? []), trait.wish];
  else if (trait.name === "openWish") home.openWishes = [...(home.openWishes ?? []), trait.text];
  else if (trait.name === "asCheapAsPossible") home.asCheapAsPossible = true;
  else home[trait.name] = trait.limit;
  profile.home = home;
}

function recallProfile(profile: Profile, remembered: readonly Remembered[]): Recalled[] {
  const put: Recalled[] = [];
  for (const { memoryId, item, isOld: old } of remembered) {
    if (item.kind !== "profile") continue;
    const [stored] = traitsOf(item.profile);
    const trait = stored && old ? softened(stored) : stored;
    if (!trait) continue;
    putTrait(profile, trait);
    put.push({ memoryId, ...heldTrait(trait) });
  }
  return put;
}

// Oldest first, the order in which they were said.
function recallEvidence(remembered: readonly Remembered[]) {
  return [...remembered].reverse().flatMap(({ memoryId, item, isOld: old }) => {
    if (item.kind !== "evidence") return [];
    const evidence: LoggedEvidence = {
      ...item.evidence,
      id: `${RECALLED}${memoryId}`,
      // Answered in another conversation: it is not one of this one's questions.
      answersQuestion: false,
      ...(old ? { strength: "weak" as const } : {}),
    };
    return [{ memoryId, key: evidence.id, item: { kind: "evidence" as const, evidence } }];
  });
}

// All in one go: observing one at a time replays the whole log for each.
function load(session: AgentSession, remembered: readonly Remembered[]): Recalled[] {
  const state = session.engine.snapshot();
  const profile: Profile = { ...state.profile };
  const traits = recallProfile(profile, remembered);
  const answers = recallEvidence(remembered);
  const evidence = [...state.evidence, ...answers.map(({ item }) => item.evidence)];
  session.engine.restore({ ...state, profile, evidence }, session.anchorTimes);
  return [...traits, ...answers];
}

interface RecallRow {
  item_key: string;
  item: unknown;
}

// Whether this conversation says something the account does not already remember.
function isNews({ item }: Held, others: readonly Row[]): boolean {
  const subjects = new Set(subjectsOf(item));
  for (const row of others) {
    const other = readItem(row.item);
    if (other === null || !subjectsOf(other).some((subject) => subjects.has(subject))) continue;
    // Said again long after, it is fresh once more.
    return isOld(row) || !isSameValue(item, other);
  }
  return true;
}

function diffMemories(
  held: readonly Held[],
  rows: readonly Row[],
  recalls: readonly RecallRow[],
  sessionId: string,
): { write: Held[]; drop: string[] } {
  const own = new Map(
    rows.filter((row) => row.source_session === sessionId).map((row) => [row.item_key, row]),
  );
  const others = rows.filter((row) => row.source_session !== sessionId);
  const recalled = new Map(recalls.map((row) => [row.item_key, readItem(row.item)]));
  const write = held.filter((entry) => {
    const before = recalled.get(entry.key);
    if (before) return !isSameValue(entry.item, before);
    // A recalled item copied here from another conversation.
    if (entry.key.startsWith(RECALLED)) return false;
    return own.has(entry.key) || isNews(entry, others);
  });
  const wanted = new Set(write.map((entry) => entry.key));
  const drop = [...own.values()]
    .filter((row) => !wanted.has(row.item_key) && readItem(row.item) !== null)
    .map((row) => row.memory_id);
  return { write, drop };
}

// The conversation without the forgotten statement, or null when it does not hold it.
function without(state: SessionState, forgotten: MemoryItem, id: string): SessionState | null {
  const evidence = (state.evidence as LoggedEvidence[]).filter(
    (logged) =>
      logged.id !== `${RECALLED}${id}` &&
      !isSameClaim({ kind: "evidence", evidence: logged }, forgotten),
  );
  const gone = new Set(
    traitsOf(state.profile)
      .filter((trait) => isSameClaim(heldTrait(trait).item, forgotten))
      .map(traitKey),
  );
  if (evidence.length === state.evidence.length && gone.size === 0) return null;
  const profile: Profile = { ...state.profile };
  if (gone.has("profile:budget")) delete profile.budget;
  if (profile.home) profile.home = homeWithout(profile.home, gone);
  return { ...state, profile, evidence };
}

function homeWithout(current: HomeWants, gone: ReadonlySet<string>): HomeWants {
  const home: HomeWants = { ...current };
  for (const name of ["maxDeposit", "maxKeyMoney", "asCheapAsPossible"] as const) {
    if (gone.has(`profile:${name}`)) delete home[name];
  }
  if (home.wishes) {
    home.wishes = home.wishes.filter((wish) => !gone.has(traitKey({ name: "wish", wish })));
  }
  if (home.openWishes) {
    home.openWishes = home.openWishes.filter(
      (text) => !gone.has(traitKey({ name: "openWish", text })),
    );
  }
  return home;
}

const SAVE_TRIES = 5;

// The version moves on, so a turn that is still writing cannot put the statement back.
async function removeFromSession(
  pool: DbPool,
  sessionId: string,
  forgotten: MemoryItem,
  memoryId: string,
): Promise<void> {
  for (let tries = 0; tries < SAVE_TRIES; tries++) {
    const [row] = await rowsOf<{ state: unknown; version: number }>(
      pool,
      "SELECT state, version FROM public.agent_sessions WHERE id = $1",
      [sessionId],
    );
    const state = SessionStateSchema.safeParse(row?.state);
    if (!row || !state.success) return;
    const next = without(state.data, forgotten, memoryId);
    if (next === null) return;
    const saved = await rowsOf(
      pool,
      `UPDATE public.agent_sessions SET state = $2::jsonb, version = version + 1
       WHERE id = $1 AND version = $3 RETURNING id`,
      [sessionId, JSON.stringify(next), row.version],
    );
    if (saved.length > 0) return;
  }
  throw new Error(`Session "${sessionId}" kept changing while a memory was being forgotten`);
}

export function createMemories(pool: DbPool): Memories {
  return {
    async recall(accountId, session) {
      const rows = await newestFirst(pool, accountId);
      const remembered = toRecall(rows, session.engine.snapshot());
      if (remembered.length === 0) return;
      const put = load(session, remembered);
      if (put.length === 0) return;
      await pool.query(
        `INSERT INTO public.memory_recalls (session_id, item_key, memory_id, item)
         SELECT $1::uuid, r->>'key', (r->>'memoryId')::uuid, r->'item'
         FROM jsonb_array_elements($2::jsonb) r
         WHERE EXISTS (SELECT 1 FROM public.agent_sessions WHERE id = $1::uuid)
         ON CONFLICT (session_id, item_key)
         DO UPDATE SET memory_id = excluded.memory_id, item = excluded.item`,
        [session.id, JSON.stringify(put)],
      );
    },

    async keep(accountId, session) {
      const rows = await newestFirst(pool, accountId);
      const recalls = await rowsOf<RecallRow>(
        pool,
        "SELECT item_key, item FROM public.memory_recalls WHERE session_id = $1",
        [session.id],
      );
      const held = heldBy(session.engine.snapshot());
      const { write, drop } = diffMemories(held, rows, recalls, session.id);
      if (drop.length > 0) {
        await pool.query(
          "DELETE FROM public.memories WHERE account_id = $1 AND memory_id = ANY($2::uuid[])",
          [accountId, drop],
        );
      }
      if (write.length === 0) return;
      // clock_timestamp(), so that the later of two said at once is the newer.
      await pool.query(
        `INSERT INTO public.memories (account_id, item, item_key, source_session, created_at)
         SELECT $1::uuid, w->'item', w->>'key', $2::uuid, clock_timestamp()
         FROM jsonb_array_elements($3::jsonb) w
         WHERE EXISTS (SELECT 1 FROM public.agent_sessions WHERE id = $2::uuid AND account_id = $1::uuid)
         ON CONFLICT (account_id, source_session, item_key)
         DO UPDATE SET item = excluded.item, created_at = excluded.created_at
         WHERE public.memories.item IS DISTINCT FROM excluded.item`,
        [accountId, session.id, JSON.stringify(write)],
      );
    },

    async list(accountId) {
      const rows = await newestFirst(pool, accountId);
      return rows.map((row) => ({
        id: row.memory_id,
        // A row this version cannot read is handed on as stored, to be exported or forgotten.
        item: readItem(row.item) ?? (row.item as MemoryItem),
        sourceSession: row.source_session,
        createdAt: row.created_at.toISOString(),
      }));
    },

    async forget(accountId, memoryId) {
      if (!UUID.test(memoryId)) return false;
      const [row] = await rowsOf<{ item: unknown }>(
        pool,
        "SELECT item FROM public.memories WHERE memory_id = $1 AND account_id = $2",
        [memoryId, accountId],
      );
      if (!row) return false;
      const item = readItem(row.item);
      if (item !== null) {
        const sessions = await rowsOf<{ id: string }>(
          pool,
          "SELECT id FROM public.agent_sessions WHERE account_id = $1",
          [accountId],
        );
        for (const { id } of sessions) await removeFromSession(pool, id, item, memoryId);
      }
      await pool.query(
        `WITH gone AS (DELETE FROM public.memories WHERE memory_id = $1 AND account_id = $2 RETURNING memory_id)
         DELETE FROM public.memory_recalls WHERE memory_id IN (SELECT memory_id FROM gone)`,
        [memoryId, accountId],
      );
      return true;
    },
  };
}
