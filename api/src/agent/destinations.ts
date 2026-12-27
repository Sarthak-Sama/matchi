import { aliasKey, haversineMeters, romanizedKey } from "@tokyo/shared";
import type { Anchor, AreaFeatures } from "@tokyo/shared";
import { destinationCalled } from "@tokyo/shared/server";

import { homeDb, rowsOf } from "../db.js";
import { areaById } from "./feature-store.js";
import type { ToolContext } from "./tool-types.js";

export interface ResolvedPlace {
  from: string;
  station_id?: string;
  place_id?: string;
  name: { untrusted_text: { name_en: string | null; name_ja: string | null } };
}

export interface FoundDestination {
  location: Pick<Anchor, "stationId" | "point">;
  resolved: ResolvedPlace;
  // Said to the person when the name alone doesn't tell what it was taken for.
  takenAs?: string;
}

type Point = { lat: number; lon: number };

// Towns or buildings of one name count as one place when all lie this near their middle.
const TOGETHER_M = 1500;

function middleOf(points: readonly Point[]): Point | null {
  if (points.length === 0) return null;
  const mean = (pick: (p: Point) => number): number =>
    points.reduce((sum, p) => sum + pick(p), 0) / points.length;
  const middle = { lat: mean((p) => p.lat), lon: mean((p) => p.lon) };
  const isNear = (p: Point): boolean =>
    haversineMeters(p.lat, p.lon, middle.lat, middle.lon) <= TOGETHER_M;
  return points.every(isNear) ? middle : null;
}

const isJapanese = (text: string): boolean => /[^\p{ASCII}]/u.test(text.normalize("NFKC"));

// Districts, from the names of the towns

const districtKey = (name: string): string =>
  aliasKey(name.trim().replace(/(?:\s+(?:area|district)|エリア|周辺)$/i, "")).replace(
    /m(?=[bmp])/g,
    "n",
  );

// "Toyotamakita" does not start with "Toyota", though its letters do.
const REST_OF_A_TOWN = /^(?:cho|machi|hon|kita|minami|higashi|nishi|naka|kami|shimo|moto)/;

function townsCalled(ctx: ToolContext, name: string): AreaFeatures[] {
  const { areas, aliases } = ctx.features;
  const key = districtKey(name);
  if (key === "") return [];
  const keysOf = (area: AreaFeatures): string[] =>
    [area.name_en, area.name_ja].map((known) => districtKey(known ?? ""));
  const aliased = new Set(
    (aliases ?? []).filter((a) => districtKey(a.alias) === key).map((a) => a.localityId),
  );
  const exact = areas.filter((a) => keysOf(a).includes(key));
  if (exact.length > 0) return exact;
  if (aliased.size > 0) return [...aliased].flatMap((id) => areaById(ctx.features, id) ?? []);
  if (key.length < 2) return [];
  return areas.filter((area) =>
    keysOf(area).some(
      (known) =>
        known.startsWith(key) && (isJapanese(key) || REST_OF_A_TOWN.test(known.slice(key.length))),
    ),
  );
}

function wardCalled(ctx: ToolContext, name: string): boolean {
  const plain = (text: string | null): string =>
    districtKey((text ?? "").replace(/(?:[\s-]*(?:ward|city|ku)|区)$/i, ""));
  return ctx.features.areas.some((area) =>
    [area.ward_name_en, area.ward_name_ja].some((ward) => ward && plain(ward) === plain(name)),
  );
}

function districtCalled(ctx: ToolContext, from: string): FoundDestination | null {
  const towns = townsCalled(ctx, from);
  const point = middleOf(towns);
  if (!point) return null;
  const [first] = towns;
  const name =
    towns.length === 1
      ? { name_en: first!.name_en, name_ja: first!.name_ja }
      : { name_en: isJapanese(from) ? null : from, name_ja: isJapanese(from) ? from : null };
  const wards = [...new Set(towns.map((t) => t.ward_name_en ?? t.ward_name_ja))];
  return {
    location: { point },
    resolved: { from, name: { untrusted_text: name } },
    takenAs: `the middle of that neighbourhood in ${wards.join(" and ")}`,
  };
}

// Well-known places, by their own name

const LANDMARKS_SQL = `
  SELECT 'poi:' || p.id AS id, p.category, p.name_en AS "nameEn", p.name AS "nameJa",
    ST_Y(p.point) AS lat, ST_X(p.point) AS lon
  FROM public.pois p
  WHERE p.category IN ('landmark', 'hospital', 'library')
    AND (p.name_en ILIKE ALL($1::text[]) OR p.name ILIKE ALL($1::text[]))
  ORDER BY (p.category = 'landmark') DESC, length(COALESCE(p.name_en, p.name)), p.id
  LIMIT 200`;

interface LandmarkRow extends Point {
  id: string;
  category: string;
  nameEn: string | null;
  nameJa: string | null;
}

const wordsOf = (name: string): string[] =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/^the\s+/, "")
    .split(/[^\p{L}\p{N}\p{M}']+/u)
    .filter((word) => word !== "")
    .map((word) => romanizedKey(word) || word);

const isUniversity = (name: string): boolean => /大学$|\b(?:university|college)\b/i.test(name);

async function landmarkCalled(ctx: ToolContext, from: string): Promise<FoundDestination | null> {
  const said = wordsOf(from);
  if (said.length === 0) return null;
  const words = from.replace(/^\s*the\s+/i, "").split(/[^\p{L}\p{N}\p{M}']+/u);
  const patterns = words.filter(Boolean).map((word) => `%${word}%`);
  const rows = await rowsOf<LandmarkRow>(ctx.pool, LANDMARKS_SQL, [patterns]);
  const names = (row: LandmarkRow): string[][] =>
    [row.nameEn, row.nameJa].map((name) => wordsOf(name ?? ""));
  const exact = rows.filter((row) => names(row).some((name) => name.join("") === said.join("")));
  // Longer names count only for a name of several words, or a university: never "Yokohama" alone.
  const starting = rows.filter(
    (row) =>
      row.category === "landmark" &&
      (names(row).some((name) => said.length > 1 && said.every((word, i) => name[i] === word)) ||
        (/大学$/.test(from.trim()) && names(row).some((name) => name[0]?.startsWith(said[0]!)))),
  );
  // One campus of several is still a guess, even where the map gives it the bare name.
  const isWhole = exact.length > 0 && !isUniversity(from);
  const named = isWhole ? exact : [...new Set([...exact, ...starting])];
  const point = middleOf(named);
  if (!point) return null;
  const { id, lat, lon, nameEn, nameJa } = named[0]!;
  return {
    location: { point: { lat, lon } },
    resolved: {
      from,
      place_id: id,
      name: { untrusted_text: { name_en: nameEn, name_ja: nameJa } },
    },
    ...(exact.length > 0 ? {} : { takenAs: nameEn ?? nameJa ?? "" }),
  };
}

// Where someone travels to: a station by its own name, then a district, then a well-known place.
// Null when nothing has the name or it could mean two places, because a wrong destination moves
// every commute.
export async function resolveDestination(
  ctx: ToolContext,
  from: string,
): Promise<FoundDestination | null> {
  const named = await destinationCalled(homeDb(ctx.pool), from);
  if (named.is === "inside" || named.is === "around") {
    const { id, nameEn, nameJa } = named.station;
    const name = { untrusted_text: { name_en: nameEn, name_ja: nameJa } };
    return { location: { stationId: id }, resolved: { from, station_id: id, name } };
  }
  if (named.is !== "unknown" || wardCalled(ctx, from)) return null;
  return districtCalled(ctx, from) ?? landmarkCalled(ctx, from);
}
