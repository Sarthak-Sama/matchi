import type { StationStop } from "../contracts/hunt.js";
import { haversineMeters } from "../domain/geo.js";
import { romanizedKey } from "../domain/text-key.js";
import type { StationPlace } from "../homes/wards.js";
import type { Db } from "./open-page.js";

export interface Station {
  id: string;
  nameJa: string;
  nameEn: string;
  aliases: string[];
  wardCode: string | null;
  lat: number;
  lon: number;
  lines: number;
  localityId: string | null;
}

// Around the wards, where people travel to but Matchi finds no homes.
export interface WiderStation extends Station {
  // Past the edge of our trains: known only so its name is not taken for a place nearer in.
  isReached: boolean;
}

interface Ward {
  code: string;
  nameJa: string;
  nameEn: string | null;
}

export interface StationBook {
  byKey: Map<string, Station[]>;
  byId: Map<string, Station>;
  wards: Ward[];
}

const STATIONS_SQL = `
  SELECT s.station_group_id AS id, s.name_ja AS "nameJa", s.name_en AS "nameEn", s.aliases,
    s.ward_code AS "wardCode", ST_Y(s.point) AS lat, ST_X(s.point) AS lon,
    (SELECT count(*)::int FROM public.station_line_members m
     WHERE m.station_group_id = s.station_group_id) AS lines,
    near.locality_id AS "localityId"
  FROM public.station_groups s
  LEFT JOIN LATERAL (
    SELECT l.locality_id FROM public.localities l ORDER BY l.geom <-> s.point, l.locality_id LIMIT 1
  ) near ON true
  ORDER BY s.station_group_id`;

const WIDER_STATIONS_SQL = `
  SELECT w.station_group_id AS id, w.name_ja AS "nameJa", w.name_en AS "nameEn", w.aliases,
    NULL AS "wardCode", ST_Y(w.point) AS lat, ST_X(w.point) AS lon,
    COALESCE(line.count, 0) AS lines, NULL AS "localityId",
    w.peak_minutes <> '{}'::jsonb AS "isReached"
  FROM public.wider_stations w
  LEFT JOIN (
    SELECT from_station_group_id AS id, count(DISTINCT rail_line_id)::int AS count
    FROM public.wider_rail_edges GROUP BY 1
  ) line ON line.id = w.station_group_id
  ORDER BY w.station_group_id`;

// Past the longest walk a named place may ask for: 4,800 m is under 0.06 degrees here.
const MAX_WALK_DEGREES = 0.06;

export async function stationPlaces(db: Db): Promise<StationPlace[]> {
  const { rows } = await db.query(
    `SELECT s.station_group_id AS "stationGroupId", s.name_ja AS "nameJa", s.name_en AS "nameEn",
       s.ward_code AS "wardCode", ST_Y(s.point) AS lat, ST_X(s.point) AS lon,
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
  return rows as StationPlace[];
}

// Same place, two operators: 早稲田 and 早稲田 are 700 m apart.
const ONE_PLACE_M = 1000;
const FAR_FROM_THE_REST_M = 5000;

function nameKeyJa(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/[(〈<「『][^)〉>」』]*[)〉>」』]$/, "")
    .replace(/[\s・「」『』"']/g, "")
    .replace(/[ヶヵがガ]/g, "ケ")
    .replace(/駅$/, "");
}

// Nihonbashi and Nihombashi, Shinbashi and Shimbashi.
const nameKeyEn = (name: string): string => `en:${romanizedKey(name).replace(/m(?=[bmp])/g, "n")}`;

function add<S extends Station>(map: Map<string, S[]>, key: string, station: S): void {
  if (!key) return;
  const list = map.get(key) ?? [];
  if (!list.includes(station)) map.set(key, [...list, station]);
}

function byName<S extends Station>(stations: readonly S[]): Map<string, S[]> {
  const byKey = new Map<string, S[]>();
  for (const station of stations) {
    for (const name of [station.nameJa, ...station.aliases]) add(byKey, nameKeyJa(name), station);
    add(byKey, nameKeyEn(station.nameEn), station);
  }
  return byKey;
}

async function loadBook(db: Db): Promise<StationBook> {
  const stations = (await db.query(STATIONS_SQL)).rows as Station[];
  const wards = (
    await db.query(
      `SELECT ward_code AS code, name_ja AS "nameJa", name_en AS "nameEn" FROM public.wards`,
    )
  ).rows as Ward[];
  return { byKey: byName(stations), byId: new Map(stations.map((s) => [s.id, s])), wards };
}

export interface WiderBook {
  byKey: Map<string, WiderStation[]>;
  byId: Map<string, WiderStation>;
}

async function loadWiderBook(db: Db): Promise<WiderBook> {
  const stations = (await db.query(WIDER_STATIONS_SQL)).rows as WiderStation[];
  return { byKey: byName(stations), byId: new Map(stations.map((s) => [s.id, s])) };
}

function oncePerDb<T>(load: (db: Db) => Promise<T>): (db: Db) => Promise<T> {
  const all = new WeakMap<Db, Promise<T>>();
  return (db) => {
    const kept = all.get(db);
    if (kept) return kept;
    const loading = load(db);
    all.set(db, loading);
    loading.catch(() => all.delete(db));
    return loading;
  };
}

export const stationBook = oncePerDb(loadBook);
export const widerBook = oncePerDb(loadWiderBook);

const OTHER_PREFECTURE = /(?:北海道|京都府|大阪府|[^\s都道府県]{2,3}県)/;

// "elsewhere" is a stated address outside the 23 wards. Osaka has a 港区 and a 日本橋 of its own.
export function wardOf(book: StationBook, address: string | null): string | "elsewhere" | null {
  if (!address) return null;
  const text = address.normalize("NFKC").replace(/^[\s〒\d-]+/, "");
  if (OTHER_PREFECTURE.test(text)) return "elsewhere";
  const start = text.replace(/^東京都?\s*/, "");
  const ward = book.wards.find(({ nameJa }) => start.startsWith(nameJa));
  if (ward) return ward.code;
  const english = /\b([a-z]+)[\s-]*(?:ku|city|ward)\b/i.exec(text)?.[1]?.toLowerCase();
  const named = english && book.wards.find(({ nameEn }) => nameEn?.toLowerCase() === english);
  if (named) return named.code;
  return /^[^\d\s]{1,6}[市郡町村]/.test(start) ? "elsewhere" : null;
}

function candidates<S extends Station>(byKey: ReadonlyMap<string, S[]>, stated: string): S[] {
  const text = stated.normalize("NFKC").trim();
  const afterLine = text.replace(/^.*(?:線|ライン|line)[\s/・「]*/i, "");
  const lastWord = text.split(/[\s/]+/).at(-1) ?? "";
  for (const name of [text, afterLine, lastWord]) {
    const found = byKey.get(nameKeyJa(name));
    if (found) return found;
  }
  if (/[^\p{ASCII}]/u.test(afterLine.normalize("NFKD").replace(/\p{M}/gu, ""))) return [];
  const key = nameKeyEn(afterLine.replace(/\b(?:sta|station)\b\.?/gi, ""));
  const english = key === "en:" ? [] : (byKey.get(key) ?? []);
  // Some romanized names lost their 丁目, so 六本木一丁目 also answers to "Roppongi".
  const shortest = Math.min(...english.map((s) => s.nameJa.length));
  return english.filter((s) => s.nameJa.length === shortest);
}

const metersBetween = (a: Station, b: Station): number =>
  haversineMeters(a.lat, a.lon, b.lat, b.lon);

function nearestTo(options: readonly Station[], sure: readonly Station[]): Station | null {
  const reach = (station: Station) => Math.min(...sure.map((s) => metersBetween(station, s)));
  const best = [...options].sort((a, b) => reach(a) - reach(b))[0]!;
  return reach(best) <= FAR_FROM_THE_REST_M ? best : null;
}

function choose(
  options: readonly Station[],
  ward: string | null,
  sure: readonly Station[],
): Station | null {
  if (options.length <= 1) return options[0] ?? null;
  const inWard = options.filter((s) => s.wardCode === ward);
  if (inWard.length === 1) return inWard[0]!;
  if (sure.length > 0) return nearestTo(options, sure);
  const onePlace = options.every((s) => metersBetween(s, options[0]!) <= ONE_PLACE_M);
  return onePlace ? [...options].sort((a, b) => b.lines - a.lines)[0]! : null;
}

export interface ResolvedStop {
  station: Station;
  walkMinutes: number | null;
}

// A name that could mean two places far apart is left out: a wrong station means a wrong commute.
export function resolveStops(
  book: StationBook,
  stops: readonly StationStop[],
  address: string | null,
): ResolvedStop[] {
  const ward = wardOf(book, address);
  if (ward === "elsewhere") return [];
  const named = stops.map((stop) => ({ stop, options: candidates(book.byKey, stop.station) }));
  const sure = named.flatMap(({ options }) => (options.length === 1 ? options : []));
  const byStation = new Map<string, ResolvedStop>();
  for (const { stop, options } of named) {
    const station = choose(options, ward, sure);
    if (!station) continue;
    const before = byStation.get(station.id);
    const walks = [before?.walkMinutes, stop.walkMinutes].filter((m) => typeof m === "number");
    byStation.set(station.id, {
      station,
      walkMinutes: walks.length > 0 ? Math.min(...walks) : null,
    });
  }
  return [...byStation.values()].sort((a, b) => (a.walkMinutes ?? 99) - (b.walkMinutes ?? 99));
}

// "Tama" may well mean the town around Tama Center, not the small station of that name.
const isAlsoATown = (book: WiderBook, { nameEn, lat, lon }: WiderStation): boolean =>
  [...book.byId.values()].some(
    (other) =>
      nameKeyEn(other.nameEn).endsWith(`${nameKeyEn(nameEn).slice(3)}center`) &&
      haversineMeters(lat, lon, other.lat, other.lon) > FAR_FROM_THE_REST_M,
  );

export type StationNamed =
  | { is: "inside"; station: Station }
  | { is: "around"; station: WiderStation }
  | { is: "past the edge" }
  // The name could mean two places.
  | { is: "unsure" }
  | { is: "unknown" };

// A station someone travels to, by its own name. The wards come first: 霞ヶ関 is also in Saitama.
export async function destinationCalled(db: Db, name: string): Promise<StationNamed> {
  const [inside, around] = await Promise.all([stationBook(db), widerBook(db)]);
  const near = candidates(inside.byKey, name);
  if (near.length > 0) {
    const station = choose(near, null, []);
    return station ? { is: "inside", station } : { is: "unsure" };
  }
  const far = candidates(around.byKey, name);
  if (far.length === 0) return { is: "unknown" };
  if (far.every((s) => !s.isReached)) return { is: "past the edge" };
  const station = far.every((s) => s.isReached) ? choose(far, null, []) : null;
  const known = station && around.byId.get(station.id);
  const byLetters = /^[\p{ASCII}]+$/u.test(name);
  if (!known || (byLetters && isAlsoATown(around, known))) return { is: "unsure" };
  return { is: "around", station: known };
}
