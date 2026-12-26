import {
  agentMessage,
  briefFromProfile,
  SITES,
  stationsNamed,
  wardsFor,
  type Destination,
  type DoorsView,
  type HuntBrief,
  type Profile,
  type Site,
  type StationPlace,
  type WardChoice,
} from "@tokyo/shared";

import { rowsOf, type DbPool } from "../db.js";
import { listMemberHomes, type MemberHome } from "./member-homes.js";

// Sites that only the person may open.
const CLOSED_SITES = new Set(["suumo", "homes-co-jp", "gaijinpot", "ur"]);
// Past the longest walk a named place may ask for: 4,800 m is under 0.06 degrees here.
const MAX_WALK_DEGREES = 0.06;
const OWN_FINDS_IN_MESSAGE = 5;

export async function loadStationTimes(
  db: DbPool,
  stationGroupIds: readonly string[],
): Promise<Record<string, Record<string, number>>> {
  const rows = await rowsOf<{ to: string; from: string; minutes: number }>(
    db,
    `SELECT to_station_group_id AS "to", from_station_group_id AS "from", minutes
     FROM public.station_travel_times
     WHERE to_station_group_id = ANY($1::text[]) AND period = 'peak'`,
    [stationGroupIds],
  );
  const times: Record<string, Record<string, number>> = {};
  for (const { to, from, minutes } of rows) (times[to] ??= {})[from] = minutes;
  return times;
}

export async function loadStations(db: DbPool): Promise<StationPlace[]> {
  return rowsOf<StationPlace>(
    db,
    `SELECT s.station_group_id AS "stationGroupId", s.name_ja AS "nameJa", s.name_en AS "nameEn",
       s.ward_code AS "wardCode",
       COALESCE((
         -- The nearest point is found flat, which is cheap; only that distance is measured in metres.
         SELECT jsonb_agg(jsonb_build_object('wardCode', w.ward_code, 'metres',
           ST_Distance(ST_ClosestPoint(w.geom, s.point)::geography, s.point::geography)))
         FROM public.wards w
         WHERE ST_DWithin(w.geom, s.point, $1)
       ), '[]'::jsonb) AS "nearWards"
     FROM public.station_groups s
     ORDER BY s.station_group_id`,
    [MAX_WALK_DEGREES],
  );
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
      `SELECT station_group_id AS id, name_ja AS "nameJa" FROM public.station_groups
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

// The whole of step 1: the brief from the profile, with the wards to search and why.
export async function briefWithWards(
  db: DbPool,
  profile: Profile,
  likedWards: readonly string[],
): Promise<{ brief: HuntBrief; choice: WardChoice }> {
  const brief = briefFromProfile(profile, await resolveDestinations(db, profile));
  const destinations = brief.anchors.flatMap((a) => a.to.stationGroupId ?? []);
  const [stations, times] = await Promise.all([
    loadStations(db),
    loadStationTimes(db, destinations),
  ]);
  const places = brief.places.map((place) => {
    const [station] = stationsNamed(place.name, stations);
    return station ? { ...place, nameJa: station.nameJa } : place;
  });
  const choice = wardsFor(brief, stations, times, likedWards);
  return { brief: { ...brief, places, wards: choice.wards }, choice };
}

async function pagesRead(db: DbPool): Promise<DoorsView["looked"]> {
  const rows = await rowsOf<{ site: string; rooms: number; free: number | null; at: Date }>(
    db,
    `SELECT s.name AS site, COALESCE(sum(p.rooms_found), 0)::int AS rooms,
       sum(p.rooms_free)::int AS free, max(p.read_at) AS at
     FROM public.source_pages p JOIN public.listing_sources s USING (source_id)
     WHERE p.ok AND p.read_at > now() - interval '24 hours'
     GROUP BY s.name ORDER BY s.name`,
  );
  return rows.map((row) => ({ ...row, at: row.at.toISOString(), unread: null }));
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
  const [read, finds] = await Promise.all([pagesRead(db), listMemberHomes(db, sessionId)]);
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
