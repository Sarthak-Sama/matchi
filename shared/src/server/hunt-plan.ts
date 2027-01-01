import { z } from "zod";

import { WishSchema, type FactValues } from "../contracts/facts.js";
import { HomeKindSchema, PartySchema, PlaceSchema, type RoomRecord } from "../contracts/homes.js";
import type { Destination, HouseCard, HuntBrief, Site } from "../contracts/hunt.js";
import type { HomesCoverage } from "../engine/contract/home.js";
import { haversineMeters } from "../domain/geo.js";
import { SITES } from "../homes/sites/index.js";
import { wardsFor, type WardChoice } from "../homes/wards.js";
import { loadCatalogRows, type CatalogRows } from "./catalog-rows.js";
import { pageKey } from "./home-drafts.js";
import {
  liveLook,
  lookCloser,
  type CloserLook,
  type LookProgress,
  type LookResult,
  type PageSeen,
  type ReadOptions,
} from "./live-look.js";
import { DAY_MS, type Db } from "./open-page.js";
import {
  destinationCalled,
  stationBook,
  stationPlaces,
  type Station,
  type StationBook,
  widerBook,
} from "./stations.js";

const DestinationSchema = z.object({
  label: z.string().min(1),
  stationGroupId: z.string().optional(),
  point: z.object({ lat: z.number(), lon: z.number() }).optional(),
  nameJa: z.string().optional(),
});

export const HuntBriefSchema: z.ZodType<HuntBrief> = z.object({
  anchors: z.array(
    z.object({
      person: z.number().int().min(1).max(6),
      to: DestinationSchema,
      maxMinutes: z.number().positive().nullable(),
    }),
  ),
  places: z.array(PlaceSchema.extend({ nameJa: z.string().optional() })),
  party: PartySchema,
  budgetYen: z.number().positive().nullable(),
  kinds: z.array(HomeKindSchema),
  layouts: z.array(z.string()).optional(),
  stayMonths: z.number().int().positive().nullable(),
  moveInBy: z.string().nullable(),
  moveInYen: z.number().positive().nullish(),
  wishes: z.array(WishSchema),
  openWishes: z.array(z.string()).optional(),
  style: z.array(z.string()),
  wards: z.array(z.string().regex(/^\d{5}$/)).default([]),
});

// Minutes from each station to one place, by train and then on foot.
export type MinutesFrom = Record<string, number>;

export interface HuntPlan {
  brief: HuntBrief;
  choice: WardChoice;
  // One for each of the brief's anchors, in order. Null where the place is outside our stations.
  minutes: (MinutesFrom | null)[];
  stationIds: (string | null)[];
  // Destinations no station times cover, to be said plainly.
  unplaced: string[];
}

const MAX_WALK_TO_STATION_M = 1500;

async function stationOf(db: Db, to: Destination): Promise<Station | null> {
  const [inside, around] = await Promise.all([stationBook(db), widerBook(db)]);
  const outer = [...around.byId.values()].filter((s) => s.isReached);
  if (to.stationGroupId) {
    const id = to.stationGroupId;
    return inside.byId.get(id) ?? outer.find((s) => s.id === id) ?? null;
  }
  if (to.point) {
    const { lat, lon } = to.point;
    const away = (s: Station) => haversineMeters(lat, lon, s.lat, s.lon);
    const [nearest] = [...inside.byId.values(), ...outer].sort((a, b) => away(a) - away(b));
    return nearest && away(nearest) <= MAX_WALK_TO_STATION_M ? nearest : null;
  }
  const named = await destinationCalled(db, to.label);
  return "station" in named ? named.station : null;
}

async function minutesTo(db: Db, stationId: string): Promise<MinutesFrom> {
  const { rows } = await db.query(
    `SELECT from_station_group_id AS id, minutes FROM public.station_peak_minutes
     WHERE to_station_group_id = $1`,
    [stationId],
  );
  const times = (rows as { id: string; minutes: number }[]).map((r) => [r.id, r.minutes]);
  return { ...(Object.fromEntries(times) as MinutesFrom), [stationId]: 0 };
}

// Step 1: where to look. likedWards come from the neighbourhood engine, best first.
export async function planHunt(
  db: Db,
  asked: HuntBrief,
  likedWards: readonly string[] = [],
): Promise<HuntPlan> {
  const book = await stationBook(db);
  const stations = await Promise.all(asked.anchors.map(({ to }) => stationOf(db, to)));
  const minutes = await Promise.all(stations.map((s) => (s ? minutesTo(db, s.id) : null)));
  const anchors = asked.anchors.map((anchor, i) => {
    const station = stations[i];
    return station ? { ...anchor, to: { ...anchor.to, stationGroupId: station.id } } : anchor;
  });
  const placed = anchors.filter((_, i) => stations[i]);
  const times = Object.fromEntries(
    stations.flatMap((s, i) => (s && minutes[i] ? [[s.id, minutes[i]]] : [])),
  );
  const places = await stationPlaces(db);
  const choice = wardsFor({ ...asked, anchors: placed }, places, times, likedWards);
  const everywhere = choice.why === "anywhere" ? book.wards.map((ward) => ward.code) : [];
  const chosen = asked.wards.length > 0 ? asked.wards : choice.wards;
  return {
    brief: { ...asked, anchors, wards: chosen.length > 0 ? chosen : everywhere },
    choice,
    minutes,
    stationIds: stations.map((s) => s?.id ?? null),
    unplaced: asked.anchors.filter((_, i) => !stations[i]).map(({ to }) => to.label),
  };
}

const LISTS_PER_FLAT_SITE = 30;
const PAGES_PER_SITE = 90;
// From the top of the budget down, because that is where people end up renting.
const BANDS: readonly (readonly [number, number])[] = [
  [0.85, 1],
  [0.7, 0.85],
  [0.5, 0.7],
  [0, 0.5],
];

const breaksMust = (brief: HuntBrief, facts: FactValues): boolean =>
  brief.wishes.some(({ fact, strength }) => strength === "must" && facts[fact] === false);

// A list card already says enough to leave most houses unopened.
function cardFits(plan: HuntPlan, site: Site, card: HouseCard): boolean {
  const { brief } = plan;
  if (card.status === "full" || breaksMust(brief, card.facts)) return false;
  if (brief.budgetYen === null || card.rentFromYen === null) return true;
  // In a share house each person rents a room. A flat is paid for together.
  const payers = site.kindOf?.(card.url) === "share_house" ? brief.party.people : 1;
  return card.rentFromYen <= brief.budgetYen / payers;
}

interface UnreadHouse {
  url: string;
  facts: FactValues;
  stations: string[];
}

// Houses a list named whose own page nobody has opened, in the order the lists gave them.
async function unreadHouses(db: Db, sourceId: string): Promise<UnreadHouse[]> {
  const { rows } = await db.query(
    `SELECT h.url, h.facts,
       ARRAY(SELECT a->>'stationGroupId' FROM jsonb_array_elements(h.access) a) AS stations
     FROM public.houses h
     WHERE h.source_id = $1 AND (h.expires_at IS NULL OR h.expires_at > now())
       AND NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.house_id = h.house_id)
     ORDER BY h.house_id`,
    [sourceId],
  );
  return rows as UnreadHouse[];
}

function reachable(plan: HuntPlan, book: StationBook, stations: readonly string[]): boolean {
  const near = new Set(plan.choice.stations.map((s) => s.stationGroupId));
  if (near.size > 0 && plan.choice.why !== "anywhere") return stations.some((id) => near.has(id));
  return stations.some((id) => plan.brief.wards.includes(book.byId.get(id)?.wardCode ?? ""));
}

function morePages(site: Site, brief: HuntBrief, { url, read, found }: PageSeen): string[] {
  if (found === 0) return [];
  if (read && site.order === "free_first" && read.houses.some((h) => h.status === "full")) {
    return [];
  }
  if (read && site.order === "cheapest_first" && brief.budgetYen !== null) {
    const rents = read.rooms.map((room) => room.rentYen);
    if (rents.length > 0 && Math.min(...rents) > brief.budgetYen) return [];
  }
  const next = site.nextPage?.(url);
  return next ? [next] : [];
}

export interface HuntOptions extends ReadOptions {
  onProgress?: (progress: LookProgress) => void;
  untilMs?: number;
  keepGoing?: () => Promise<boolean>;
}

function listGroups(site: Site, brief: HuntBrief): string[][] {
  const { budgetYen } = brief;
  if (!site.band || budgetYen === null) return [site.addresses(brief).map(({ url }) => url)];
  return BANDS.map(([from, to]) =>
    site.band!(brief, Math.round(budgetYen * from), Math.round(budgetYen * to)).map((b) => b.url),
  );
}

function addLook(total: LookResult, look: LookResult): LookResult {
  return {
    ...look,
    pagesRead: total.pagesRead + look.pagesRead,
    pagesLeft: total.pagesLeft + look.pagesLeft,
    problem: look.problem ?? total.problem,
    rooms: total.rooms + look.rooms,
    free: total.free + look.free,
    rejected: total.rejected + look.rejected,
    houseIds: [...total.houseIds, ...look.houseIds],
    cards: [...total.cards, ...look.cards],
  };
}

// Steps 2 to 4 for one open site: its lists in the right order, then the houses that still fit.
export async function lookAtSite(
  db: Db,
  site: Site,
  plan: HuntPlan,
  options: HuntOptions = {},
): Promise<LookResult | null> {
  const groups = listGroups(site, plan.brief).filter((group) => group.length > 0);
  if (groups.length === 0) return null;
  const lists = site.order === "free_first" ? PAGES_PER_SITE : LISTS_PER_FLAT_SITE;
  let total: LookResult | null = null;
  // Progress counts the whole site, not the part being read.
  const report = (part: LookProgress) =>
    options.onProgress?.({
      ...part,
      pagesRead: part.pagesRead + (total?.pagesRead ?? 0),
      rooms: part.rooms + (total?.rooms ?? 0),
      free: part.free + (total?.free ?? 0),
    });
  for (const [i, group] of groups.entries()) {
    const look = await liveLook(db, site.id, group, {
      ...options,
      onProgress: report,
      page: "list",
      maxPages: lists - (total?.pagesRead ?? 0),
      follow: (seen) => morePages(site, plan.brief, seen),
    });
    total = total ? addLook(total, look) : look;
    if (total.stopped) {
      total.pagesLeft += groups.slice(i + 1).flat().length;
      return total;
    }
  }
  const book = await stationBook(db);
  const cards = new Map(
    total!.cards.filter((card) => URL.canParse(card.url)).map((card) => [pageKey(card.url), card]),
  );
  const houses = (await unreadHouses(db, site.id)).filter((house) => {
    const card = cards.get(pageKey(house.url));
    if (card && !cardFits(plan, site, card)) return false;
    return !breaksMust(plan.brief, house.facts) && reachable(plan, book, house.stations);
  });
  if (houses.length === 0) return total;
  const opened = await liveLook(
    db,
    site.id,
    houses.map((house) => house.url),
    {
      ...options,
      onProgress: report,
      page: "home",
      maxPages: PAGES_PER_SITE - total!.pagesRead,
    },
  );
  return addLook(total!, opened);
}

// The open sites that may be read now for this search.
export async function sitesToLookAt(db: Db, plan: HuntPlan): Promise<Site[]> {
  // No station near enough for everyone means there is nothing to open.
  if (plan.brief.wards.length === 0) return [];
  const { rows } = await db.query(
    "SELECT source_id FROM public.listing_sources WHERE enabled AND door = 'live'",
  );
  const live = new Set((rows as { source_id: string }[]).map((row) => row.source_id));
  return SITES.filter(
    (site) => live.has(site.id) && listGroups(site, plan.brief).flat().length > 0,
  );
}

const brokenLook = (sourceId: string, error: unknown): LookResult => ({
  sourceId,
  pagesRead: 0,
  pagesLeft: 0,
  rooms: 0,
  free: 0,
  houseIds: [],
  cards: [],
  rejected: 0,
  stopped: "failed",
  problem: "failed",
  detail: error instanceof Error ? error.message : String(error),
});

// Side by side, because each site has its own pace. The command and the worker's job both use this.
export async function lookAtSites(
  db: Db,
  sites: readonly Site[],
  plan: HuntPlan,
  options: HuntOptions & { onSiteDone?: (look: LookResult) => void } = {},
): Promise<LookResult[]> {
  const looks = await Promise.all(
    sites.map(async (site) => {
      const look = await lookAtSite(db, site, plan, options).catch((error: unknown) => {
        // One broken site must not lose the others.
        console.error(`${site.id}:`, error);
        return brokenLook(site.id, error);
      });
      if (look) options.onSiteDone?.(look);
      return look;
    }),
  );
  return looks.filter((look) => look !== null);
}

export const CLOSER_LOOKS = 24;

// Step 6: the fees, pictures and plan of the homes that could still reach the first twenty, sites
// side by side. roomIds come most likely first.
export async function lookCloserAt(
  db: Db,
  rows: CatalogRows,
  roomIds: readonly string[],
  options: HuntOptions = {},
): Promise<CloserLook[]> {
  const now = (options.now ?? (() => new Date()))().getTime();
  const rooms = new Map(rows.rooms.map((room) => [room.roomId, room]));
  const sources = new Map(rows.houses.map((house) => [house.houseId, house.sourceId]));
  const isRead = (room: RoomRecord) =>
    room.checkedAt !== null && now - Date.parse(room.checkedAt) < DAY_MS;
  const bySource = new Map<string, string[]>();
  for (const roomId of roomIds.slice(0, CLOSER_LOOKS)) {
    const room = rooms.get(roomId);
    const source = room && sources.get(room.houseId);
    if (!source || isRead(room)) continue;
    bySource.set(source, [...(bySource.get(source) ?? []), roomId]);
  }
  const looks = await Promise.all(
    [...bySource.values()].map(async (ids) => {
      const done: CloserLook[] = [];
      for (const id of ids) {
        if ((options.now ?? (() => new Date()))().getTime() >= (options.untilMs ?? Infinity)) break;
        const look = await lookCloser(db, id, options);
        done.push(look);
        if (["refused", "paused", "day_limit", "not_allowed"].includes(look.problem ?? "")) break;
      }
      return done;
    }),
  );
  return looks.flat();
}

// Step 7, from source_pages. unread holds what each look left behind.
export async function coverageOf(
  db: Db,
  homes: number,
  unread: ReadonlyMap<string, number>,
  now = new Date(),
): Promise<HomesCoverage> {
  const { rows } = await db.query(
    `SELECT s.source_id AS site, s.name, sum(coalesce(p.rooms_found, 0))::int AS rooms,
       sum(coalesce(p.rooms_free, 0))::int AS free, max(p.read_at) AS at
     FROM public.listing_sources s JOIN public.source_pages p USING (source_id)
     WHERE s.enabled AND p.ok AND p.read_at > $1 GROUP BY s.source_id ORDER BY s.name`,
    [new Date(now.getTime() - DAY_MS)],
  );
  const looked = (
    rows as { site: string; name: string; rooms: number; free: number; at: Date }[]
  ).map((row) => ({ ...row, at: row.at.toISOString(), unread: unread.get(row.site) ?? 0 }));
  return { homes, sites: looked.length, looked };
}

export function coverageLine(coverage: HomesCoverage, notIn: readonly string[] = []): string {
  const { homes, sites, looked } = coverage;
  const parts = [`I compared ${homes} homes from ${sites} ${sites === 1 ? "site" : "sites"}.`];
  for (const { name, unread } of looked) {
    if (unread > 0)
      parts.push(`${unread} ${unread === 1 ? "page" : "pages"} at ${name} not read yet.`);
  }
  if (notIn.length > 0) parts.push(`Not in yet: ${notIn.join(", ")}.`);
  return parts.join(" ");
}

export interface PersonLink {
  site: string;
  name: string;
  urls: string[];
}

// Closed sites, with their own filters set, for the person to open.
export async function personLinks(db: Db, brief: HuntBrief): Promise<PersonLink[]> {
  const { rows } = await db.query("SELECT source_id, name, door FROM public.listing_sources");
  const sources = rows as { source_id: string; name: string; door: string }[];
  return SITES.flatMap((site) => {
    const source = sources.find((row) => row.source_id === site.id);
    if (source?.door !== "never") return [];
    const urls = site.addresses(brief).map(({ url }) => url);
    return urls.length > 0 ? [{ site: site.id, name: source.name, urls }] : [];
  });
}

export interface Hunt<R> {
  plan: HuntPlan;
  looks: LookResult[];
  closer: CloserLook[];
  rows: CatalogRows;
  ranking: R;
  coverage: HomesCoverage;
  links: PersonLink[];
}

// Ranks what is stored, best first, and says how many homes it compared.
export type RankHomes<R extends { roomIds: string[]; compared: number }> = (
  rows: CatalogRows,
  plan: HuntPlan,
) => Promise<R>;

// The whole of a search, start to finish. A page that streams calls the steps above one by one.
export async function hunt<R extends { roomIds: string[]; compared: number }>(
  db: Db,
  brief: HuntBrief,
  rank: RankHomes<R>,
  options: HuntOptions & {
    likedWards?: readonly string[];
    // Turns the photos of these rooms into numbers. The photo model lives in the worker.
    readPhotos?: (roomIds: readonly string[]) => Promise<unknown>;
  } = {},
): Promise<Hunt<R>> {
  const plan = await planHunt(db, brief, options.likedWards);
  const looks = await lookAtSites(db, await sitesToLookAt(db, plan), plan, options);

  const first = await loadCatalogRows(db);
  const { roomIds } = await rank(first, plan);
  const closer = await lookCloserAt(db, first, roomIds, options);
  // Without photo numbers a home is still ranked, on its age.
  await options.readPhotos?.(roomIds.slice(0, CLOSER_LOOKS)).catch((error: unknown) => {
    console.error("photos:", error);
  });
  const isChanged = closer.length > 0 || options.readPhotos !== undefined;
  const rows = isChanged ? await loadCatalogRows(db) : first;
  const ranking = await rank(rows, plan);
  const unread = new Map(looks.map((look) => [look.sourceId, look.pagesLeft]));
  return {
    plan,
    looks,
    closer,
    rows,
    ranking,
    coverage: await coverageOf(db, ranking.compared, unread, options.now?.()),
    links: await personLinks(db, plan.brief),
  };
}
