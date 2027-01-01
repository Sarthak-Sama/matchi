// Turns a home's written address into a point and one of our localities, offline, from the points
// loaded by `pnpm import:address-points` (出典: 街区レベル位置参照情報・大字・町丁目位置参照情報
// 国土交通省). No address ever leaves the machine.
import type { StationAccess } from "../contracts/homes.js";
import { haversineMeters } from "../domain/geo.js";
import type { Db } from "./open-page.js";
import { stationBook, type Station } from "./stations.js";

export type PointPrecision = "block" | "town" | "station";

export interface Placed {
  lat: number;
  lon: number;
  precision: PointPrecision;
  localityId: string | null;
}

interface Town {
  wardCode: string;
  name: string;
  key: string;
  hasChome: boolean;
}

interface Gazetteer {
  wards: { code: string; name: string }[];
  towns: Town[];
  localities: Map<string, string>;
}

interface Reading {
  town: Town;
  // Null when the address does not say which.
  chome: string | null;
  block: string | null;
}

interface Point {
  lat: number;
  lon: number;
  precision: "block" | "town";
  town: Town;
}

type Stop = StationAccess & { station: Station };

const WALK_M_PER_MINUTE = 80;
// A stated walk follows streets, so the straight line is shorter. This much longer is a mistake.
const SLACK_M = 1000;
const UNSTATED_WALK_MINUTES = 30;

const OLD_FORMS =
  "澁區澤櫻龍瀧邊邉齋齊濱國廣惠榮藏條關兩舘嶋嶌曾萬圓學靑淸德髙冨峯淵檜濤鶯麴蠣籠祗豐壽寶";
const NEW_FORMS =
  "渋区沢桜竜滝辺辺斎斉浜国広恵栄蔵条関両館島島曽万円学青清徳高富峰渕桧涛鴬麹蛎篭祇豊寿宝";
const NEW_FORM = new Map([...OLD_FORMS].map((old, i) => [old, [...NEW_FORMS][i]!]));
// Written or left out as the advert likes: 市ヶ谷 and 市谷, 松が谷 and 松ケ谷, 堀之内 and 堀ノ内.
const SOMETIMES_WRITTEN = /[ヶヵケがガっッつツのノ之乃]/;

const newForms = (text: string): string =>
  [...text.normalize("NFKC")].map((char) => NEW_FORM.get(char) ?? char).join("");

function loosely(text: string): { key: string; ends: number[] } {
  let key = "";
  const ends: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (SOMETIMES_WRITTEN.test(text[i]!)) continue;
    key += text[i];
    ends.push(i + 1);
  }
  return { key, ends };
}

const nameKey = (name: string): string => loosely(newForms(name)).key;

// Spaces stay only between two numbers, where "1-2 301" must not become "1-2301".
function tidy(address: string): string {
  return newForms(address)
    .replace(/\s+/g, " ")
    .replace(/(?<!\d) | (?!\d)/g, "")
    .replace(/^[^区]*?(?=東京都)/, "")
    .replace(/^(?:日本[、,]?)?(?:(?:住所|所在地):?)?(?:〒?\d{3}-?\d{4} ?)?(?:東京都?)?/, "");
}

const KANJI_DIGITS = "〇一二三四五六七八九";
const KANJI_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

function kanjiValue(text: string): number {
  let total = 0;
  let digit = 0;
  for (const char of text) {
    const unit = KANJI_UNITS[char];
    if (unit === undefined) digit = digit * 10 + KANJI_DIGITS.indexOf(char);
    else {
      total += (digit || 1) * unit;
      digit = 0;
    }
  }
  return total + digit;
}

// 一丁目二番三号, but not the 一番館 of a building.
const numbered = (text: string): string =>
  text
    .replace(/[〇一二三四五六七八九十百千]+(?=丁|番(?![町館街])|号(?!館))/g, (kanji) =>
      String(kanjiValue(kanji)),
    )
    .replace(/(?<=\d)[-‐-―−ー─━一](?=\d)/g, "-");

function numbersIn(text: string, town: Town): Pick<Reading, "chome" | "block"> {
  const nothing = { chome: null, block: null };
  const match = /^-?(\d+)(丁目?|番地?|号)?(?:[-ノの]?(\d+))?/.exec(numbered(text));
  if (!match) return nothing;
  const [, first, unit, second] = match;
  const number = String(Number(first));
  if (unit === "号") return nothing;
  if (!town.hasChome) return unit?.startsWith("丁") ? nothing : { chome: "", block: number };
  if (unit?.startsWith("番")) return nothing;
  return { chome: number, block: second ? String(Number(second)) : null };
}

// The longest town name the text starts with, or nothing when the text seems to name another one.
function townsAt(text: string, towns: readonly Town[]): { town: Town; after: string }[] {
  const { key, ends } = loosely(text);
  const found = towns.filter((town) => key.startsWith(town.key));
  const longest = Math.max(0, ...found.map((town) => town.key.length));
  const after = text.slice(ends[longest - 1] ?? 0);
  const startsNumber = after === "" || /^[-\d〇一二三四五六七八九十百丁]/.test(after);
  // 蠣殻町 is not the 日本橋 it follows, and 南 alone is too short to trust before a word.
  if (!startsNumber && /^\p{Script=Han}{0,4}町/u.test(after)) return [];
  if (!startsNumber && longest === 1) return [];
  return found.filter((town) => town.key.length === longest).map((town) => ({ town, after }));
}

// Adverts may drop these from 神田神保町 or 日本橋人形町.
const DROPPED_PREFIXES = ["", "神田", "日本橋"];

function townsNamed(rest: string, towns: readonly Town[]): { town: Town; after: string }[] {
  for (const prefix of DROPPED_PREFIXES) {
    const found = townsAt(prefix + rest, towns).filter(
      ({ town }) => town.key.length > prefix.length,
    );
    if (found.length > 0) return found;
  }
  return [];
}

// Every reading of the address. More than one only when it names no ward.
function readingsOf(gazetteer: Gazetteer, address: string): { all: Reading[]; inWard: boolean } {
  const text = tidy(address);
  const ward = gazetteer.wards.find(({ name }) => text.startsWith(name));
  const rest = ward ? text.slice(ward.name.length).replace(/^大?字/, "") : text;
  const towns = ward
    ? gazetteer.towns.filter((town) => town.wardCode === ward.code)
    : gazetteer.towns;
  const all = townsNamed(rest, towns).map(({ town, after }) => ({
    town,
    ...numbersIn(after, town),
  }));
  return { all, inWard: ward !== undefined };
}

async function pointOf(db: Db, { town, chome, block }: Reading): Promise<Point | null> {
  const stem = `${town.wardCode}|${town.name}`;
  const keys = [`${stem}||`];
  if (chome) keys.unshift(`${stem}|${chome}|`);
  if (chome !== null && block) keys.unshift(`${stem}|${chome}|${block}`);
  const { rows } = await db.query(
    `SELECT ST_Y(point) AS lat, ST_X(point) AS lon, precision FROM public.address_points
     WHERE key = ANY($1::text[]) ORDER BY array_position($1::text[], key) LIMIT 1`,
    [keys],
  );
  const found = rows[0] as Omit<Point, "town"> | undefined;
  return found ? { ...found, town } : null;
}

async function loadGazetteer(db: Db): Promise<Gazetteer> {
  const points = await db.query("SELECT key FROM public.address_points WHERE precision = 'town'");
  const wards = await db.query("SELECT ward_code AS code, name_ja AS name FROM public.wards");
  const localities = await db.query(
    "SELECT ward_code, name_ja, locality_id FROM public.localities",
  );
  const towns = new Map<string, Town>();
  for (const { key } of points.rows as { key: string }[]) {
    const [wardCode = "", name = "", chome = ""] = key.split("|");
    const town = towns.get(`${wardCode}|${name}`) ?? {
      wardCode,
      name,
      key: nameKey(name),
      hasChome: false,
    };
    town.hasChome ||= chome !== "";
    towns.set(`${wardCode}|${name}`, town);
  }
  return {
    wards: (wards.rows as Gazetteer["wards"]).map((w) => ({ ...w, name: newForms(w.name) })),
    towns: [...towns.values()],
    localities: new Map(
      (localities.rows as { ward_code: string; name_ja: string; locality_id: string }[]).map(
        (row) => [`${row.ward_code}|${nameKey(row.name_ja)}`, row.locality_id],
      ),
    ),
  };
}

const gazetteers = new WeakMap<Db, Promise<Gazetteer>>();

async function gazetteerOf(db: Db): Promise<Gazetteer> {
  const loading = gazetteers.get(db) ?? loadGazetteer(db);
  gazetteers.set(db, loading);
  const forget = (): boolean => gazetteers.delete(db);
  const gazetteer = await loading.catch((error: unknown) => {
    forget();
    throw error;
  });
  // Nothing imported yet: look again next time.
  if (gazetteer.towns.length === 0) forget();
  return gazetteer;
}

function fits(point: Point, stops: readonly Stop[]): boolean {
  return stops.some(({ station, walkMinutes, stated }) => {
    const minutes = stated ? walkMinutes : UNSTATED_WALK_MINUTES;
    const metres = haversineMeters(point.lat, point.lon, station.lat, station.lon);
    return metres <= minutes * WALK_M_PER_MINUTE + SLACK_M;
  });
}

async function localityOf(db: Db, gazetteer: Gazetteer, point: Point): Promise<string | null> {
  const named = gazetteer.localities.get(`${point.town.wardCode}|${point.town.key}`);
  if (named) return named;
  const { rows } = await db.query(
    `SELECT locality_id FROM public.localities
     WHERE ST_Covers(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326)) ORDER BY locality_id LIMIT 1`,
    [point.lon, point.lat],
  );
  return (rows[0] as { locality_id: string } | undefined)?.locality_id ?? null;
}

async function addressPoint(
  db: Db,
  gazetteer: Gazetteer,
  address: string,
  stops: readonly Stop[],
): Promise<Point | null> {
  const { all, inWard } = readingsOf(gazetteer, address);
  // Without a ward, only a station can say which town of that name is meant.
  if (!inWard && stops.length === 0) return null;
  const points = await Promise.all(all.map((reading) => pointOf(db, reading)));
  const found = points.filter((point) => point !== null);
  const near = stops.length > 0 ? found.filter((point) => fits(point, stops)) : found;
  return near.length === 1 ? near[0]! : null;
}

// Block, then town, then the stated station and walk. An address far from every stated station
// counts for nothing: saying less is better than a wrong exact point.
export async function geocode(
  db: Db,
  address: string | null,
  access: readonly StationAccess[],
): Promise<Placed | null> {
  const book = await stationBook(db);
  const stops = access.flatMap((stop) => {
    const station = book.byId.get(stop.stationGroupId);
    return station ? [{ ...stop, station }] : [];
  });
  const gazetteer = await gazetteerOf(db);
  const point = address ? await addressPoint(db, gazetteer, address, stops) : null;
  if (point) {
    const { lat, lon, precision } = point;
    return { lat, lon, precision, localityId: await localityOf(db, gazetteer, point) };
  }
  const [nearest] = [...stops].sort(
    (a, b) => Number(b.stated) - Number(a.stated) || a.walkMinutes - b.walkMinutes,
  );
  if (!nearest) return null;
  const { lat, lon, localityId } = nearest.station;
  return { lat, lon, precision: "station", localityId };
}

// Run after homes are saved. A later save keeps a block or town point. Returns how many moved.
export async function placeHouses(db: Db, houseIds: readonly string[]): Promise<number> {
  const { rows } = await db.query(
    "SELECT house_id, address, access FROM public.houses WHERE house_id = ANY($1::bigint[])",
    [houseIds],
  );
  let moved = 0;
  for (const house of rows as {
    house_id: string;
    address: string | null;
    access: StationAccess[];
  }[]) {
    const placed = await geocode(db, house.address, house.access);
    if (!placed) continue;
    const updated = await db.query(
      `UPDATE public.houses SET point = ST_SetSRID(ST_MakePoint($2, $3), 4326),
         point_precision = $4, locality_id = $5, updated_at = now()
       WHERE house_id = $1 AND (point_precision IS DISTINCT FROM $4
         OR locality_id IS DISTINCT FROM $5
         OR NOT coalesce(ST_Equals(point, ST_SetSRID(ST_MakePoint($2, $3), 4326)), false))
       RETURNING house_id`,
      [house.house_id, placed.lon, placed.lat, placed.precision, placed.localityId],
    );
    moved += updated.rows.length;
  }
  return moved;
}
