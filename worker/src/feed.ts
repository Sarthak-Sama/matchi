// Homes an operator hands over as a file. The format is in docs/listing-feed-format.md.
import {
  checkRooms,
  FactKeySchema,
  FEE_KEYS,
  roomNumberKey,
  type FactValues,
  type Fees,
  type HomeKind,
  type ReadRoom,
} from "@tokyo/shared";
import {
  closeRooms,
  enqueue,
  inTransaction,
  pageKey,
  saveRead,
  type Saved,
} from "@tokyo/shared/server";
import type { Pool } from "pg";

import { hasCollapsed, tooManyFailed } from "./changed.js";
import understandHouse from "./jobs/understand-house.js";

type Row = Record<string, string>;

export interface BadRow {
  // As a person counts them: the first home is row 1.
  row: number;
  why: string;
}

export interface FeedResult {
  // Null when the file was taken in. Otherwise nothing was changed.
  refused: string | null;
  bad: BadRow[];
  houses: number;
  rooms: number;
  closed: number;
}

export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = (): void => {
    row.push(cell);
    if (row.some((value) => value.trim() !== "")) rows.push(row);
    row = [];
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") endRow();
    else if (char !== "\r") cell += char;
  }
  if (quoted) throw new Error("A quoted value is never closed");
  endRow();
  return rows;
}

const COLUMNS = new Set([
  "house_url",
  "house_name",
  "kind",
  "address",
  "stations",
  "built_year",
  "room",
  "status",
  "available_from",
  "rent_yen",
  "total_yen",
  ...FEE_KEYS.map((key) => `${key}_yen`),
  "size_sqm",
  "layout",
  "floor",
  "min_months",
  "facts",
  "photos",
  "updated_on",
]);
const REQUIRED = ["house_url", "kind", "room", "status", "rent_yen"];

function checkColumns(names: Iterable<string>): void {
  const given = new Set(names);
  // A misspelt fee would otherwise be a fee nobody stated.
  const unknown = [...given].filter((name) => !COLUMNS.has(name));
  if (unknown.length > 0) throw new Error(`Unknown columns: ${unknown.join(", ")}`);
  const missing = REQUIRED.filter((name) => !given.has(name));
  if (missing.length > 0) throw new Error(`Missing columns: ${missing.join(", ")}`);
}

/** Every value as text, whether the file is CSV or JSON. */
export function feedRows(text: string): Row[] {
  const body = text.replace(/^\uFEFF/, "");
  if (/^\s*[[{]/.test(body)) {
    const json: unknown = JSON.parse(body);
    if (!Array.isArray(json)) throw new Error("A JSON feed is a list of rooms");
    const rows = json.map((item: unknown): Row => {
      if (typeof item !== "object" || item === null) throw new Error("Each room is an object");
      return Object.fromEntries(
        Object.entries(item).map(([name, value]) => [name, String(value ?? "").trim()]),
      );
    });
    checkColumns(rows.flatMap((row) => Object.keys(row)));
    return rows;
  }
  const [head = [], ...lines] = csvRows(body);
  const names = head.map((name) => name.trim());
  checkColumns(names);
  return lines.map((cells) => {
    // A comma too many moves every later figure into the wrong column.
    const isWhole = cells.length === names.length;
    return isWhole ? Object.fromEntries(names.map((name, i) => [name, cells[i]!.trim()])) : {};
  });
}

class BadValue extends Error {}

const KINDS: readonly HomeKind[] = ["share_house", "apartment", "house"];
const STATUSES = ["open", "soon", "full"] as const;

function numberIn(row: Row, name: string): number | null {
  const text = row[name];
  if (!text) return null;
  if (!/^\d+(?:\.\d+)?$/.test(text)) throw new BadValue(`${name} is not a plain number: ${text}`);
  return Number(text);
}

function wholeIn(row: Row, name: string): number | null {
  const value = numberIn(row, name);
  if (value !== null && !Number.isInteger(value)) throw new BadValue(`${name} must be whole`);
  return value;
}

function dateIn(row: Row, name: string): string | null {
  const text = row[name];
  if (!text) return null;
  const date = new Date(`${text}T00:00:00Z`);
  const isDate = !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
  if (!isDate) throw new BadValue(`${name} is not a date like 2027-01-31: ${text}`);
  return text;
}

function oneOf<T extends string>(row: Row, name: string, allowed: readonly T[]): T {
  const found = allowed.find((value) => value === row[name]);
  if (!found) throw new BadValue(`${name} must be one of ${allowed.join(", ")}`);
  return found;
}

const listIn = (row: Row, name: string): string[] =>
  (row[name] ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);

function stopsIn(row: Row): NonNullable<ReadRoom["stops"]> {
  return listIn(row, "stations").map((text) => {
    const match = /^(.+?)(?::(\d{1,2}))?$/.exec(text)!;
    return { station: match[1]!, walkMinutes: match[2] ? Number(match[2]) : null };
  });
}

function factsIn(row: Row): FactValues {
  return Object.fromEntries(
    listIn(row, "facts").map((text) => {
      const [name, value = ""] = text.split("=").map((part) => part.trim());
      const key = FactKeySchema.safeParse(name);
      if (!key.success) throw new BadValue(`facts: ${name} is not one of ours`);
      if (value === "yes" || value === "no") return [key.data, value === "yes"];
      if (/^\d+(?:\.\d+)?$/.test(value)) return [key.data, Number(value)];
      throw new BadValue(`facts: ${name} must be yes, no or a number`);
    }),
  );
}

// 0 means there is none. An empty cell means nobody said, which is never the same.
function feesIn(row: Row, at: string): Partial<Fees> {
  return Object.fromEntries(
    FEE_KEYS.map((key) => {
      const yen = wholeIn(row, `${key}_yen`);
      if (yen === null) return [key, { state: "unknown" }];
      return yen === 0
        ? [key, { state: "zero", from: "listing", at }]
        : [key, { state: "known", yen, from: "listing", at }];
    }),
  );
}

const hostOf = (url: string): string => new URL(url).hostname.replace(/^www\./, "");

function houseUrlIn(row: Row, sourceUrl: string): string {
  const text = row.house_url ?? "";
  if (!URL.canParse(text)) throw new BadValue("house_url is not a web address");
  if (hostOf(text) !== hostOf(sourceUrl)) throw new BadValue("house_url is on another site");
  const url = new URL(text);
  url.hash = "";
  return url.href;
}

interface FeedRoom {
  houseUrl: string;
  kind: HomeKind;
  room: ReadRoom;
}

function roomIn(row: Row, sourceUrl: string, at: string): FeedRoom {
  if (Object.keys(row).length === 0) throw new BadValue("The row has too many or too few values");
  const rentYen = wholeIn(row, "rent_yen");
  if (rentYen === null) throw new BadValue("rent_yen is empty");
  if (!row.room) throw new BadValue("room is empty");
  const houseUrl = houseUrlIn(row, sourceUrl);
  const stops = stopsIn(row);
  const room: ReadRoom = {
    label: row.room,
    layout: row.layout || null,
    sizeSqm: numberIn(row, "size_sqm"),
    tatami: null,
    rentYen,
    fees: feesIn(row, at),
    statedTotalYen: wholeIn(row, "total_yen"),
    status: oneOf(row, "status", STATUSES),
    availableFrom: dateIn(row, "available_from"),
    stops: stops.length > 0 ? stops : null,
    address: row.address || null,
    url: null,
    facts: factsIn(row),
    bedroomsTatami: null,
    planUrl: null,
    previewUrl: null,
    photos: listIn(row, "photos").map((url) => ({ url, label: "" })),
    advertiser: null,
    updatedOn: dateIn(row, "updated_on"),
    buildingName: row.house_name || null,
    builtYear: wholeIn(row, "built_year"),
    floor: wholeIn(row, "floor"),
    minMonths: wholeIn(row, "min_months"),
  };
  const { rejected } = checkRooms([room]);
  if (rejected[0]) throw new BadValue(rejected[0].why);
  return { houseUrl, kind: oneOf(row, "kind", KINDS), room };
}

// The store tells rooms apart by number, however it is written.
const roomKey = (label: string | null): string => roomNumberKey(label) ?? label ?? "";

interface FeedHouse {
  url: string;
  kind: HomeKind;
  rooms: ReadRoom[];
  // Rows of this house that failed. Its other stored rooms are then left as they are.
  rejected: { why: string; text: string }[];
}

interface Feed {
  houses: Map<string, FeedHouse>;
  bad: BadRow[];
  // A bad row that does not even say which house it is about.
  hasLostRow: boolean;
}

function readFeed(rows: readonly Row[], sourceUrl: string, at: string): Feed {
  const feed: Feed = { houses: new Map(), bad: [], hasLostRow: false };
  const houseAt = (url: string, kind: HomeKind): FeedHouse => {
    const key = pageKey(url);
    const house = feed.houses.get(key) ?? { url, kind, rooms: [], rejected: [] };
    feed.houses.set(key, house);
    return house;
  };
  rows.forEach((row, i) => {
    try {
      const { houseUrl, kind, room } = roomIn(row, sourceUrl, at);
      const house = houseAt(houseUrl, kind);
      if (house.kind !== kind) throw new BadValue("kind differs from the house's other rows");
      if (house.rooms.some(({ label }) => roomKey(label) === roomKey(room.label))) {
        throw new BadValue(`room ${room.label} is in the file twice`);
      }
      house.rooms.push(room);
    } catch (error) {
      if (!(error instanceof BadValue)) throw error;
      feed.bad.push({ row: i + 1, why: error.message });
      try {
        const kind = KINDS.find((one) => one === row.kind) ?? "share_house";
        houseAt(houseUrlIn(row, sourceUrl), kind).rejected.push({ why: error.message, text: "" });
      } catch {
        feed.hasLostRow = true;
      }
    }
  });
  return feed;
}

interface Offered {
  roomId: string;
  houseKey: string;
  label: string | null;
}

async function offeredRooms(pool: Pool, sourceId: string): Promise<Offered[]> {
  const { rows } = await pool.query<Offered>(
    `SELECT r.room_id::text AS "roomId", h.source_key AS "houseKey", r.label
     FROM public.rooms r JOIN public.houses h USING (house_id)
     WHERE h.source_id = $1 AND r.status <> 'closed'`,
    [sourceId],
  );
  return rows;
}

async function saveHouse(
  pool: Pool,
  sourceId: string,
  house: FeedHouse,
  now: Date,
): Promise<Saved> {
  const name = house.rooms[0]!.buildingName ?? "";
  const card = {
    name,
    homeKind: house.kind,
    rentFromYen: null,
    rentToYen: null,
    stops: house.rooms[0]!.stops ?? [],
    facts: {},
    url: house.url,
  };
  return saveRead(pool, {
    sourceId,
    url: house.url,
    read: { rooms: house.rooms, houses: [card], statedFree: null, rejected: house.rejected },
    now,
    home: { houseKey: pageKey(house.url), houseUrl: house.url },
  });
}

/**
 * Takes in a whole feed: every room the operator has. A bad row is dropped and named. Past the
 * limits nothing is changed at all, so a corrected file can simply be sent again.
 */
export async function importFeed(
  pool: Pool,
  sourceId: string,
  text: string,
  { acceptDrop = false, now = new Date() } = {},
): Promise<FeedResult> {
  const source = await pool.query<{ url: string }>(
    `SELECT url FROM public.listing_sources
     WHERE source_id = $1 AND enabled AND door = 'stored'`,
    [sourceId],
  );
  if (!source.rows[0]) throw new Error(`${sourceId} is switched off, or may not be kept`);
  const { houses, bad, hasLostRow } = readFeed(
    feedRows(text),
    source.rows[0].url,
    now.toISOString(),
  );
  const full = [...houses].filter(([, house]) => house.rooms.length > 0);
  const rooms = full.reduce((sum, [, house]) => sum + house.rooms.length, 0);
  const result: FeedResult = { refused: null, bad, houses: full.length, rooms, closed: 0 };

  const offered = await offeredRooms(pool, sourceId);
  const isListed = ({ houseKey, label }: Offered): boolean =>
    houses.get(houseKey)?.rooms.some((room) => roomKey(room.label) === roomKey(label)) ?? false;
  const found = offered.filter(isListed).length;
  if (rooms === 0) return { ...result, refused: "It holds no room that passes the checks" };
  if (tooManyFailed(bad.length, rooms)) {
    return { ...result, refused: `${bad.length} of ${bad.length + rooms} rows failed the checks` };
  }
  if (!acceptDrop && hasCollapsed(offered.length - found, found)) {
    const refused = `${offered.length - found} of ${offered.length} rooms on offer are not in it`;
    return { ...result, refused };
  }

  for (const [, house] of full) {
    const saved = await saveHouse(pool, sourceId, house, now);
    result.closed += saved.closed;
    for (const houseId of saved.houseIds) await enqueue(pool, understandHouse, { v: 1, houseId });
  }
  // A house the file leaves out has no rooms left, unless a row nobody could read was about it.
  const left = hasLostRow ? [] : offered.filter(({ houseKey }) => !houses.has(houseKey));
  const ids = left.map((room) => room.roomId);
  result.closed += await inTransaction(pool, (client) => closeRooms(client, ids, now));
  return result;
}
