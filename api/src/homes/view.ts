import { createHash } from "node:crypto";

import {
  briefFromProfile,
  isRoomGone,
  placeRingsOf,
  placeStationsOf,
  type AreaFeatures,
  type Engine,
  type HomeCard,
  type HomeInventory,
  type HomeNearMiss,
  type HomeRanked,
  type HomeRecommendation,
  type HomeSession,
  type HomesCoverage,
  type HomesView,
  type Profile,
  type TasteSpace,
  type TransitGraphs,
} from "@tokyo/shared";
import { stationBook, type StationBook } from "@tokyo/shared/server";

import type { AgentSession } from "../agent/session.js";
import { namesOf } from "../agent/tool-format-homes.js";
import type { Config } from "../config.js";
import { homeDb, rowsOf, type DbPool } from "../db.js";
import {
  handedOverCard,
  handedOverDetail,
  storedCards,
  storedDetail,
  type CardRef,
  type CardsDeps,
  type Places,
} from "./cards.js";
import { createCommutes } from "./commute.js";
import { handedOver, memberSourceId, type HandedOver } from "./handed-over.js";
import { checklistFor, inquiryFor } from "./inquiry-draft.js";
import { InventoryStore, type StoredHomes } from "./inventory-store.js";
import { sitesBeingRead } from "./look.js";
import { listMemberHomes, type MemberHome } from "./member-homes.js";
import type { HomesPage, HomesService, OpenHomes, ShownHome } from "./service.js";
import { createStylePictures, createTasteSpace } from "./taste-space.js";

export interface HomesDeps {
  pool: DbPool;
  graphs: TransitGraphs;
  config: Pick<Config, "HOMES_SAMPLE" | "CARD_PHOTOS" | "TASTE_ENABLED"> &
    Partial<Pick<Config, "LIVE_LOOK_ENABLED">>;
  // The same list the engines were made with: homes point into it.
  areas: () => Promise<readonly AreaFeatures[]>;
  log?: { warn(obj: object, msg: string): void };
  refreshMs?: number;
}

const FIRST_PAGE = 20;
// How long a ranking may go on using one idea of "now".
const SAME_NOW_MS = 10 * 60_000;
const COVERAGE_MS = 30_000;
const STORED_ID = /^\d+$/;
const HOMES_IN_MIND = 8;

type Looked = HomesCoverage["looked"];

// What one conversation's inventory was made from. It lives and dies with that session's engine.
interface Opened {
  sessionId: string;
  stored: StoredHomes;
  mineKey: string;
  mine: HandedOver | null;
  asked: string;
  inventory: HomeInventory;
  // The same homes, with the named places reaching further, by how far.
  wider: Map<number, HomeInventory>;
  until: number;
}

function firstShown(rows: readonly HomeRanked[], cards: Record<string, HomeCard>): ShownHome[] {
  const names = namesOf(cards);
  return rows
    .filter((row) => cards[row.houseId])
    .slice(0, HOMES_IN_MIND)
    .map(({ houseId, roomIds, rank }) => ({ houseId, roomIds, rank, name: names.get(houseId)! }));
}

// The database gives an object's keys back in another order.
const sortKeys = (_: string, value: unknown): unknown =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value;

// Everything a ranking follows from except the stored homes.
function askedBy(
  { engine, anchorTimes }: AgentSession,
  found: readonly MemberHome[],
  space: TasteSpace | null,
): string {
  const asked = [engine.snapshot(), Object.keys(anchorTimes).sort(), found, space?.spaceId ?? null];
  return createHash("sha1").update(JSON.stringify(asked, sortKeys)).digest("hex");
}

const LOOKED_SQL = `
  WITH homes AS (
    SELECT h.source_id, count(*)::int AS rooms,
      (count(*) FILTER (WHERE r.status = 'open'
        AND (r.check_result IS DISTINCT FROM 'closed' OR r.checked_at < r.last_seen_at)))::int
        AS free,
      max(r.last_seen_at) AS at
    FROM public.rooms r JOIN public.houses h USING (house_id)
    JOIN public.listing_sources s USING (source_id)
    WHERE (h.expires_at IS NULL OR h.expires_at > now())
      AND (s.keep_hours IS NULL OR r.last_seen_at > now() - s.keep_hours * interval '1 hour')
    GROUP BY h.source_id
  ), pages AS (
    SELECT source_id, max(read_at) FILTER (WHERE ok) AS at,
      (count(*) FILTER (WHERE NOT ok))::int AS unread
    FROM public.source_pages WHERE read_at > now() - interval '24 hours' GROUP BY source_id
  )
  SELECT s.source_id AS site, s.name, COALESCE(homes.rooms, 0) AS rooms,
    COALESCE(homes.free, 0) AS free, greatest(homes.at, pages.at) AS at,
    COALESCE(pages.unread, 0) AS unread
  FROM public.listing_sources s LEFT JOIN homes USING (source_id) LEFT JOIN pages USING (source_id)
  WHERE s.enabled AND (s.kind = 'sample') = $1 AND greatest(homes.at, pages.at) IS NOT NULL
  ORDER BY s.name`;

async function loadLooked(pool: DbPool, sample: boolean): Promise<Looked> {
  const rows = await rowsOf<Omit<Looked[number], "at"> & { at: Date }>(pool, LOOKED_SQL, [sample]);
  return rows.map((row) => ({ ...row, at: row.at.toISOString() }));
}

// Newest first, so a site's line carries its latest time.
function lookedByPerson(mine: HandedOver): Looked {
  const lines = new Map<string, Looked[number]>();
  for (const { site, seenAt, room } of mine.homes.values()) {
    const id = memberSourceId(site);
    const name = mine.sources.get(id)!.name;
    const line = lines.get(id) ?? { site: id, name, rooms: 0, free: 0, at: seenAt, unread: 0 };
    line.rooms += 1;
    if (room.status === "open") line.free += 1;
    lines.set(id, line);
  }
  return [...lines.values()];
}

function sitesOf(stored: StoredHomes, mine: HandedOver | null): number {
  const own = [...(mine?.homes.values() ?? [])].map((home) => home.site ?? memberSourceId(null));
  return new Set([...stored.sourceIds, ...own]).size;
}

// The home a row, a question or a waiting line speaks about, with the room where one is named.
function refsIn(
  answer: HomeRecommendation,
  rows: readonly HomeRanked[],
  nearMisses: readonly HomeNearMiss[],
): CardRef[] {
  const refs = new Map<string, string | null>();
  for (const row of [...answer.shortlist, ...rows]) refs.set(row.houseId, row.roomId);
  const question = answer.nextQuestion;
  const others: (string | null)[] = answer.waiting.map((home) => home.houseId);
  for (const row of [...answer.shortlist, ...rows]) {
    others.push(row.strongest?.against ?? null, row.compromise?.against ?? null);
  }
  if (question?.kind === "home_pair") others.push(question.a, question.b);
  if (question?.kind === "style_pair") others.push(question.a.houseId, question.b.houseId);
  for (const houseId of others) {
    if (houseId !== null && !refs.has(houseId)) refs.set(houseId, null);
  }
  for (const { best } of nearMisses) {
    best.houseIds.forEach((houseId, i) => {
      if (!refs.has(houseId)) refs.set(houseId, best.roomIds[i]!);
    });
  }
  return [...refs].map(([houseId, roomId]) => ({ houseId, roomId }));
}

function rankedHome(ranking: HomeSession, houseId: string): HomeRanked | null {
  const standing = ranking.whyNot(houseId);
  if (!("rank" in standing)) return null;
  const from = standing.rank - 1;
  return ranking.list({ sort: "best", only: [], from, count: 1 }).rows[0] ?? null;
}

const minutesAt = (
  { parts }: HomeInventory,
  profile: Profile,
  houseId: string,
): Record<string, number | null> => {
  const part = parts.find(({ catalog }) => catalog.houseIndex.has(houseId));
  const house = part?.catalog.houseIndex.get(houseId) ?? -1;
  return Object.fromEntries(
    profile.anchors.map(({ id }) => {
      const minutes = part?.minutes[id]?.[house] ?? NaN;
      return [id, Number.isNaN(minutes) ? null : minutes];
    }),
  );
};

const ENOUGH_NEARBY = 3;

export function createHomesService(deps: HomesDeps): HomesService {
  const { pool, config } = deps;
  const sample = config.HOMES_SAMPLE;
  const cardsDeps: CardsDeps = { pool, sample, cardPhotos: config.CARD_PHOTOS };
  const warn = (what: string) => (error: unknown) => deps.log?.warn({ err: error }, what);
  const store = new InventoryStore(pool, {
    sample,
    onError: warn("homes.refresh_failed"),
    ...(deps.refreshMs === undefined ? {} : { refreshMs: deps.refreshMs }),
  });
  const commutes = createCommutes(deps);
  const currentSpace = createTasteSpace(pool, warn("homes.style_space_failed"));
  const tasteSpace = async () => (config.TASTE_ENABLED ? currentSpace() : null);
  const stylePictures = createStylePictures({
    ...cardsDeps,
    onError: warn("homes.reference_photos_failed"),
  });
  const opened = new WeakMap<Engine, Opened>();
  const spaces = new WeakMap<Engine, TasteSpace | null>();
  const placesOf = new WeakMap<readonly AreaFeatures[], Places>();
  let looked: { rows: Promise<Looked>; at: number } | null = null;

  const places = (areas: readonly AreaFeatures[], book: StationBook): Places => {
    let known = placesOf.get(areas);
    if (!known) {
      const byId = new Map(areas.map((area) => [area.locality_id, area]));
      known = { stations: book.byId, areas: byId };
      placesOf.set(areas, known);
    }
    return known;
  };

  const lookedNow = (): Promise<Looked> => {
    if (!looked || Date.now() - looked.at > COVERAGE_MS) {
      const rows = loadLooked(pool, sample);
      const entry = { rows, at: Date.now() };
      looked = entry;
      rows.catch(() => {
        if (looked === entry) looked = null;
      });
    }
    return looked.rows;
  };

  const inventoryFor = async (
    session: AgentSession,
    profile: Profile,
    stored: StoredHomes,
    found: readonly MemberHome[],
    areas: readonly AreaFeatures[],
    book: StationBook,
  ): Promise<Opened> => {
    const wanted = profile.home?.places ?? [];
    const mineKey = JSON.stringify(found);
    const asked = JSON.stringify([
      profile.anchors.map(({ id, period, stationId, point }) => [id, period, stationId, point]),
      wanted.map((place) => [place.name, place.withinKm]),
    ]);
    const before = opened.get(session.engine);
    const isSame = before?.sessionId === session.id && before.stored === stored;
    const isMineSame = isSame && before.mineKey === mineKey;
    const now = Date.now();
    if (isMineSame && before.asked === asked && now < before.until) return before;

    let mine = isMineSame ? before.mine : null;
    if (!isMineSame && found.length > 0) {
      mine = await handedOver({ pool, sample }, found, book, areas, stored.feePriors);
    }
    const [storedMinutes, ownMinutes] = await Promise.all([
      commutes.shared(profile.anchors, stored.access),
      mine ? commutes.own(profile.anchors, mine.access) : {},
    ]);
    const stations = [...book.byId.values()].map(({ id, ...station }) => ({
      ...station,
      stationGroupId: id,
    }));
    const pickEnds = found
      .map((home) => Date.parse(home.pickUntil))
      .filter((endsAt) => endsAt > now);
    const next: Opened = {
      sessionId: session.id,
      stored,
      mineKey,
      mine,
      asked,
      inventory: {
        parts: [
          { catalog: stored.catalog, minutes: storedMinutes },
          ...(mine ? [{ catalog: mine.catalog, minutes: ownMinutes }] : []),
        ],
        now,
        placeStations: placeStationsOf(wanted, stations),
        placeRings: placeRingsOf(wanted, stations),
      },
      wider: new Map(),
      until: Math.min(now + SAME_NOW_MS, stored.endsAt, ...pickEnds.map((endsAt) => endsAt + 1)),
    };
    opened.set(session.engine, next);
    return next;
  };

  // Someone who names a place with nothing free by it is shown the nearest that there is.
  const rankNear = (
    engine: Engine,
    { inventory, wider }: Opened,
  ): { ranking: HomeSession; widenedKm: number | null } => {
    const ranking = engine.homes(inventory);
    const rings = inventory.placeRings ?? [];
    if (rings.length === 0 || ranking.recommend().total > 0) return { ranking, widenedKm: null };
    let found: { ranking: HomeSession; widenedKm: number | null } = { ranking, widenedKm: null };
    for (const { km, stations } of rings) {
      let reaching = wider.get(km);
      if (!reaching) {
        const names = Object.keys(inventory.placeStations ?? {});
        const placeStations = Object.fromEntries(names.map((name) => [name, stations]));
        const placeRings = rings.filter((ring) => ring.km > km);
        reaching = { ...inventory, placeStations, placeRings };
        wider.set(km, reaching);
      }
      const next = engine.homes(reaching);
      const { total } = next.recommend();
      if (total > 0) found = { ranking: next, widenedKm: km };
      if (total >= ENOUGH_NEARBY) break;
    }
    return found;
  };

  const openHomes = (
    { ranking, widenedKm }: ReturnType<typeof rankNear>,
    { inventory, mine, stored }: Opened,
    profile: Profile,
    where: Places,
    style: ReturnType<typeof stylePictures>,
    remember: (view: HomesView) => void,
  ): OpenHomes => {
    // Only what this conversation can see: the stored homes, and its own.
    const cardsFor = async (refs: readonly CardRef[]): Promise<Record<string, HomeCard>> => {
      const own = refs.flatMap(({ houseId }) => {
        const home = mine?.homes.get(houseId);
        if (!home) return [];
        const source = mine!.sources.get(home.house.sourceId)!;
        return [handedOverCard(home, source, where, config.CARD_PHOTOS)];
      });
      const shared = refs.filter(({ houseId }) => stored.catalog.houseIndex.has(houseId));
      const cards = [...own, ...(await storedCards(cardsDeps, shared, where))];
      return Object.fromEntries(cards.map((card) => [card.houseId, card]));
    };
    const refOf = (houseId: string): CardRef => {
      const ranked = rankedHome(ranking, houseId);
      return { houseId, roomId: ranked?.houseId === houseId ? ranked.roomId : null };
    };

    const list = async (options: Parameters<OpenHomes["list"]>[0]): Promise<HomesPage> => {
      const { rows, total } = ranking.list(options);
      const cards = await cardsFor(rows);
      const next = options.from + rows.length;
      return {
        // A home deleted a moment ago has no card, and nothing to show.
        rows: rows.filter((row) => cards[row.houseId]),
        cards,
        total,
        silent: ranking.recommend().silent,
        next: rows.length > 0 && next < total ? next : null,
      };
    };

    // The picks first, then the first page of the list.
    const firstRows = (shortlist: readonly HomeRanked[]): HomeRanked[] => {
      const picks = new Set(shortlist.map((home) => home.houseId));
      const page = ranking.list({ sort: "best", only: [], from: 0, count: FIRST_PAGE }).rows;
      return [...shortlist, ...page.filter((home) => !picks.has(home.houseId))];
    };

    // Two homes to choose between by their photos can only be asked about when both can be shown.
    const withPictures = async (
      answer: HomeRecommendation,
    ): Promise<[HomeRecommendation, Pick<HomesView, "stylePair">]> => {
      const question = answer.nextQuestion;
      if (question?.kind !== "style_pair") return [answer, {}];
      const [a, b] = await style.pair(question.a.houseId!, question.b.houseId!);
      if (a && b) return [answer, { stylePair: { a, b } }];
      return [{ ...answer, shouldStop: true, nextQuestion: null }, {}];
    };

    const view = async (): Promise<HomesView> => {
      const [answer, pictures] = await withPictures(ranking.recommend());
      const rows = firstRows(answer.shortlist);
      const nearMisses = ranking.nearMisses();
      const [cards, lines, stillReading] = await Promise.all([
        cardsFor(refsIn(answer, rows, nearMisses)),
        lookedNow(),
        config.LIVE_LOOK_ENABLED && !sample ? sitesBeingRead(pool, briefFromProfile(profile)) : [],
      ]);
      const hasCard = (home: HomeRanked): boolean => cards[home.houseId] !== undefined;
      const made: HomesView = {
        recommendation: { ...answer, shortlist: answer.shortlist.filter(hasCard) },
        rows: rows.filter(hasCard),
        cards,
        coverage: {
          homes: answer.openCount,
          sites: sitesOf(stored, mine),
          looked: [...lines, ...(mine ? lookedByPerson(mine) : [])],
          stillReading,
        },
        pendingChecks: 0,
        cursor: stored.asOf,
        sample,
        ...(widenedKm === null ? {} : { widenedKm }),
        ...pictures,
        nearMisses: nearMisses.filter(({ best }) => best.houseIds.every((id) => cards[id])),
      };
      remember(made);
      return made;
    };

    const detail: OpenHomes["detail"] = async (houseId) => {
      const card = (await cardsFor([refOf(houseId)]))[houseId];
      if (!card) return null;
      const home = mine?.homes.get(houseId);
      const parts = home ? handedOverDetail(home) : await storedDetail(cardsDeps, card);
      const ranked = rankedHome(ranking, houseId);
      const known = { card, ranked, ...parts };
      return {
        ...known,
        minutesByAnchor: minutesAt(inventory, profile, houseId),
        inquiry: inquiryFor(known, profile),
        checklist: checklistFor(known, profile),
      };
    };

    return {
      ranking,
      view,
      list,
      cards: (ids) => cardsFor(ids.map(refOf)),
      shown: async (refs) => Object.values(await cardsFor(refs)),
      styleGrid: style.grid,
      styleRefs: style.refs,
      first: async () => {
        const rows = firstRows(ranking.picks());
        return firstShown(rows, await cardsFor(rows));
      },
      order: () => firstRows(ranking.picks()).map((home) => home.houseId),
      detail,
    };
  };

  const storedNow = (session: AgentSession, areas: readonly AreaFeatures[]) =>
    Promise.all([
      store.current(areas),
      listMemberHomes(pool, session.id),
      stationBook(homeDb(pool)),
      tasteSpace(),
    ]);

  const open = async (session: AgentSession): Promise<OpenHomes> => {
    const { engine } = session;
    const areas = await deps.areas();
    const [stored, found, book, space] = await storedNow(session, areas);
    const { profile } = engine.snapshot();
    const made = await inventoryFor(session, profile, stored, found, areas, book);
    // Setting it starts the ranking afresh, so only when it is another one.
    if ((spaces.get(engine) ?? null) !== space) {
      engine.setTasteSpace(space);
      spaces.set(engine, space);
    }
    const near = rankNear(engine, made);
    const style = stylePictures(near.ranking, space, session.seed);
    const asked = askedBy(session, found, space);
    const remember = (view: HomesView): void => {
      session.shown = { asked, at: Date.now(), homes: firstShown(view.rows, view.cards) };
    };
    return openHomes(near, made, profile, places(areas, book), style, remember);
  };

  return {
    warm() {
      const loads = deps
        .areas()
        .then((areas) =>
          Promise.all([store.current(areas), stationBook(homeDb(pool)), currentSpace()]),
        );
      loads.catch(warn("homes.warm_failed"));
    },

    tasteSpace,

    async saved(refs, found) {
      const areas = await deps.areas();
      const [stored, book] = await Promise.all([store.current(areas), stationBook(homeDb(pool))]);
      const where = places(areas, book);
      const wanted = new Set(refs.map((ref) => ref.houseId));
      const own = found.filter((home) => wanted.has(home.house.houseId));
      const [cards, mine] = await Promise.all([
        storedCards(
          cardsDeps,
          refs.filter(({ houseId }) => STORED_ID.test(houseId)),
          where,
        ),
        own.length > 0
          ? handedOver({ pool, sample }, own, book, areas, stored.feePriors)
          : { homes: new Map<string, MemberHome>(), sources: new Map() },
      ]);
      const added = [...mine.homes.values()].map((home) =>
        handedOverCard(home, mine.sources.get(home.house.sourceId)!, where, config.CARD_PHOTOS),
      );
      return [...cards, ...added];
    },

    open,

    async shown(session) {
      const last = session.shown;
      const now = Date.now();
      if (last && last.homes.length > 0 && now - last.at < SAME_NOW_MS) {
        const [stored, found, , space] = await storedNow(session, await deps.areas());
        const isThere = ({ houseId, roomIds }: ShownHome): boolean =>
          !STORED_ID.test(houseId) || !roomIds.some((id) => isRoomGone(stored.catalog, id, now));
        if (last.asked === askedBy(session, found, space) && last.homes.every(isThere)) {
          return last.homes;
        }
      }
      return (await open(session)).first();
    },
  };
}
