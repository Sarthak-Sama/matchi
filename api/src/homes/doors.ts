import {
  agentMessage,
  areasNamed,
  briefFromProfile,
  SITES,
  stationsNamed,
  wardsFor,
  type Destination,
  type DoorsView,
  type HuntBrief,
  type LookSite,
  type Profile,
  type Site,
  type WardChoice,
} from "@tokyo/shared";
import { stationPlaces } from "@tokyo/shared/server";

import { homeDb, rowsOf, type DbPool } from "../db.js";
import { lookIdOf, readLook } from "./look.js";
import { listMemberHomes, type MemberHome } from "./member-homes.js";

// Sites that only the person may open.
const CLOSED_SITES = new Set(["suumo", "homes-co-jp", "gaijinpot", "ur"]);
const OWN_FINDS_IN_MESSAGE = 5;

export async function loadStationTimes(
  db: DbPool,
  stationGroupIds: readonly string[],
): Promise<Record<string, Record<string, number>>> {
  const rows = await rowsOf<{ to: string; from: string; minutes: number }>(
    db,
    `SELECT to_station_group_id AS "to", from_station_group_id AS "from", minutes
     FROM public.station_peak_minutes
     WHERE to_station_group_id = ANY($1::text[])`,
    [stationGroupIds],
  );
  const times: Record<string, Record<string, number>> = {};
  for (const { to, from, minutes } of rows) (times[to] ??= {})[from] = minutes;
  return times;
}

// Each commute's station, with its Japanese name. A commute given as a point uses the nearest.
export async function resolveDestinations(
  db: DbPool,
  profile: Profile,
): Promise<Record<string, Destination>> {
  const resolved: Record<string, Destination> = {};
  for (const { id, label, stationId, point } of profile.anchors) {
    if (stationId === undefined && point === undefined) continue;
    const [station] = await rowsOf<{ id: string; nameJa: string }>(
      db,
      `SELECT station_group_id AS id, name_ja AS "nameJa" FROM public.destination_stations
       WHERE station_group_id = $1 OR $1::text IS NULL
       ORDER BY point <-> ST_SetSRID(ST_MakePoint($2, $3), 4326) LIMIT 1`,
      [stationId ?? null, point?.lon ?? null, point?.lat ?? null],
    );
    if (station) {
      resolved[id] = {
        label,
        stationGroupId: station.id,
        nameJa: station.nameJa,
        ...(point === undefined ? {} : { point }),
      };
    }
  }
  return resolved;
}

// The wards of the neighbourhoods they want to live in.
async function wardsNamed(db: DbPool, areas: readonly string[]): Promise<string[]> {
  if (areas.length === 0) return [];
  const known = await rowsOf<Parameters<ReturnType<typeof areasNamed>>[0]>(
    db,
    `SELECT l.locality_id, l.name_en, l.name_ja, l.ward_code,
       w.name_en AS ward_name_en, w.name_ja AS ward_name_ja
     FROM public.localities l JOIN public.wards w USING (ward_code) ORDER BY l.locality_id`,
  );
  return [...new Set(known.filter(areasNamed(areas)).map((area) => area.ward_code))];
}

// The whole of step 1: the brief from the profile, with the wards to search and why.
export async function briefWithWards(
  db: DbPool,
  profile: Profile,
  likedWards: readonly string[],
): Promise<{ brief: HuntBrief; choice: WardChoice }> {
  const brief = briefFromProfile(profile, await resolveDestinations(db, profile));
  const destinations = brief.anchors.flatMap((a) => a.to.stationGroupId ?? []);
  const [stations, times, named] = await Promise.all([
    stationPlaces(homeDb(db)),
    loadStationTimes(db, destinations),
    wardsNamed(db, profile.home?.areas ?? []),
  ]);
  const places = brief.places.map((place) => {
    const [station] = stationsNamed(place.name, stations);
    return station ? { ...place, nameJa: station.nameJa } : place;
  });
  const choice = wardsFor(brief, stations, times, likedWards, named);
  return { brief: { ...brief, places, wards: choice.wards }, choice };
}

// `sites` is how far this search's own look got. Without one, what was left unread is not known.
async function pagesRead(db: DbPool, sites: readonly LookSite[]): Promise<DoorsView["looked"]> {
  const rows = await rowsOf<{ site: string; rooms: number; free: number | null; at: Date }>(
    db,
    `SELECT s.name AS site, COALESCE(sum(p.rooms_found), 0)::int AS rooms,
       sum(p.rooms_free)::int AS free, max(p.read_at) AS at
     FROM public.source_pages p JOIN public.listing_sources s USING (source_id)
     WHERE p.ok AND p.read_at > now() - interval '24 hours'
     GROUP BY s.name ORDER BY s.name`,
  );
  const left = new Map(sites.map((line) => [line.name, line.left]));
  return rows.map((row) => ({
    ...row,
    at: row.at.toISOString(),
    unread: left.get(row.site) ?? null,
  }));
}

// What the person's own browser added, counted per site like the pages Matchi read.
function handedOver(finds: readonly MemberHome[], sites: readonly Site[]): DoorsView["looked"] {
  const bySite = new Map<string, DoorsView["looked"][number]>();
  // Newest first, so a site's line carries its latest time.
  for (const { site, seenAt } of finds) {
    const id = site ?? "pasted";
    const name = sites.find((s) => s.id === id)?.name ?? site ?? "Pasted pages";
    const line = bySite.get(id) ?? { site: name, rooms: 0, free: null, at: seenAt, unread: null };
    line.rooms += 1;
    bySite.set(id, line);
  }
  return [...bySite.values()];
}

// Links to single homes only: a site's front page tells an agent nothing.
function ownLinks(finds: readonly MemberHome[]): string[] {
  const links = finds.map(({ house }) => house.url);
  const single = links.filter((link) => URL.canParse(link) && new URL(link).pathname !== "/");
  return [...new Set(single)].slice(0, OWN_FINDS_IN_MESSAGE);
}

export async function doorsFor(
  db: DbPool,
  sessionId: string,
  brief: HuntBrief,
  sites: readonly Site[] = SITES,
): Promise<DoorsView> {
  const [read, finds] = await Promise.all([
    readLook(db, lookIdOf(brief)).then((look) => pagesRead(db, look?.sites ?? [])),
    listMemberHomes(db, sessionId),
  ]);
  const open = sites
    .filter((site) => CLOSED_SITES.has(site.id))
    .flatMap((site) =>
      site.addresses(brief).map((address) => ({ site: site.name ?? site.id, ...address })),
    );
  return {
    looked: [...read, ...handedOver(finds, sites)],
    open,
    agentMessage: agentMessage(brief, ownLinks(finds)),
  };
}
