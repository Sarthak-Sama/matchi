import { createHash } from "node:crypto";

import {
  checkRooms,
  FactValuesSchema,
  FeeKeySchema,
  FeeSchema,
  siteFor,
  UNKNOWN_FEES,
  type HandedOverVia,
  type HouseRecord,
  type PhotoReading,
  type ReadRoom,
  type RoomRecord,
  type StationAccess,
} from "@tokyo/shared";
import { BLOCK_LOCK, countOperators, loadBlocks } from "@tokyo/shared/server";
import { z } from "zod";

import { homeDb, rowsOf, type DbPool } from "../db.js";

const MAX_ROOMS = 200;
// In one conversation. The oldest go first.
const MAX_KEPT = 1000;
const PICK_HOURS = 24;
const SQM_PER_TATAMI = 1.62;
const DEFAULT_WALK_MINUTES = 10;

// A link that is not a web address is dropped, not refused with its room.
const isWebAddress = (link: string): boolean =>
  /^https?:\/\/\S+$/i.test(link) && URL.canParse(link);
const Link = z
  .string()
  .max(2000)
  .nullable()
  .transform((link) => (link !== null && isWebAddress(link) ? link : null));
const Text = z.string().max(300).nullable();
const Count = z.number().int().nonnegative().max(100_000_000).nullable();
const Size = z.number().positive().max(2000).nullable();
const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .catch(null);

const ReadRoomSchema = z.object({
  label: Text.default(null),
  layout: Text.default(null),
  sizeSqm: Size.default(null),
  tatami: Size.default(null),
  rentYen: z.number().int().positive().max(100_000_000),
  fees: z.partialRecord(FeeKeySchema, FeeSchema).nullable().default(null),
  statedTotalYen: Count.default(null),
  status: z.enum(["open", "soon", "full"]).nullable().default(null),
  availableFrom: Day.default(null),
  stops: z
    .array(z.object({ station: z.string().min(1).max(100), walkMinutes: Count }))
    .max(10)
    .nullable()
    .default(null),
  address: Text.default(null),
  url: Link.default(null),
  facts: FactValuesSchema.nullable().default(null),
  bedroomsTatami: z.array(z.number().positive().max(200)).max(10).nullable().default(null),
  planUrl: Link.default(null),
  previewUrl: Link.default(null),
  photos: z
    .array(z.object({ url: z.string().max(2000), label: z.string().max(100) }))
    .max(60)
    .nullable()
    .default(null),
  advertiser: Text.default(null),
  updatedOn: Day.default(null),
  buildingName: Text.optional(),
  builtYear: z.number().int().min(1850).max(2100).nullable().optional(),
  floor: z.number().int().min(-5).max(100).nullable().optional(),
  minMonths: Count.optional(),
  termMonths: Count.optional(),
  nextUpdateOn: Day.optional(),
}) satisfies z.ZodType<ReadRoom>;

const AddedSchema = z.object({
  via: z.enum(["extension", "paste", "tap", "photo", "mail", "agent"]),
  // A pasted page with no links has no address.
  sourceUrl: z.string().max(2000).refine(isWebAddress).nullable(),
  seenAt: z.iso.datetime({ offset: true }),
  rooms: z.array(z.unknown()).max(MAX_ROOMS),
});
export type AddedHomes = z.input<typeof AddedSchema>;

// What the page called the building. Only for telling homes apart: a card never shows it.
interface Told {
  buildingName: string | null;
  address: string | null;
}

export interface MemberHome {
  id: string;
  via: HandedOverVia;
  // A site's id, or the host name of a site Matchi does not know.
  site: string | null;
  sourceUrl: string | null;
  seenAt: string;
  // After this it can no longer be a pick.
  pickUntil: string;
  house: HouseRecord;
  room: RoomRecord;
  told: Told;
}

export interface Added {
  added: string[];
  leftOut: { why: string; text: string }[];
}

interface Page {
  via: HandedOverVia;
  sourceUrl: string | null;
  seenAt: string;
  site: string | null;
  siteName: string | null;
}

interface StationName {
  id: string;
  name: string;
  nameEn: string | null;
  wardJa: string | null;
}

const bare = (station: string): string =>
  station
    .normalize("NFKC")
    .trim()
    .replace(/(駅|\s*station|\s*sta\.?)$/i, "");

async function stationNames(db: DbPool, rooms: readonly ReadRoom[]): Promise<StationName[]> {
  const names = rooms.flatMap((room) => (room.stops ?? []).map((stop) => bare(stop.station)));
  if (names.length === 0) return [];
  return rowsOf<StationName>(
    db,
    `SELECT s.station_group_id AS id, s.name_ja AS name, s.name_en AS "nameEn", w.name_ja AS "wardJa"
     FROM public.station_groups s LEFT JOIN public.wards w USING (ward_code)
     WHERE s.name_ja = ANY($1::text[]) OR lower(s.name_en) = ANY($2::text[])
     ORDER BY s.station_group_id`,
    [names, names.map((name) => name.toLowerCase())],
  );
}

// Two stations can share a name; the address says which one is meant.
function stationFor(
  stop: string,
  address: string | null,
  stations: readonly StationName[],
): StationName | undefined {
  const name = bare(stop);
  const named = stations.filter(
    (s) => s.name === name || s.nameEn?.toLowerCase() === name.toLowerCase(),
  );
  return named.find((s) => s.wardJa !== null && address?.includes(s.wardJa)) ?? named[0];
}

function accessOf(room: ReadRoom, stations: readonly StationName[]): StationAccess[] {
  return (room.stops ?? []).flatMap(({ station, walkMinutes }) => {
    const match = stationFor(station, room.address, stations);
    if (!match) return [];
    return [
      {
        stationGroupId: match.id,
        walkMinutes: walkMinutes ?? DEFAULT_WALK_MINUTES,
        stated: walkMinutes !== null,
      },
    ];
  });
}

// The same home on the same site, whatever the price is today.
function sameHomeKey(room: ReadRoom, page: Page): string {
  const host = page.sourceUrl === null ? null : new URL(page.sourceUrl).hostname;
  const home = [host, room.url, room.label, room.layout, room.sizeSqm ?? room.tatami, room.floor];
  // Without its own link, only the rest of the row tells two homes apart.
  const row = room.url ? [] : [room.address, room.rentYen, room.stops, room.buildingName];
  return JSON.stringify([...home, ...row]);
}

function uuidFrom(text: string): string {
  const hex = createHash("sha256").update(text).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const NO_PHOTOS_READ = {
  style: null,
  wordScores: null,
  stylePhotos: 0,
  condition: null,
  conditionSd: null,
  looks: [],
};

const SHARE_WORDS = /シェア|ドミトリー|相部屋|share|dorm/i;
const DORM_WORDS = /ドミトリー|相部屋|dorm/i;

function toHome(
  id: string,
  room: ReadRoom,
  page: Page,
  stations: readonly StationName[],
): Row["home"] {
  const words = `${room.label ?? ""} ${room.layout ?? ""}`;
  // A flat states its layout; a share house lets rooms without one.
  const shared = SHARE_WORDS.test(words) || (room.layout === null && room.sizeSqm === null);
  const stop = room.stops?.[0]?.station;
  const station = stop === undefined ? undefined : stationFor(stop, room.address, stations);
  const what = room.layout ?? (shared ? "Room" : "Home");
  const nearEn = station?.nameEn ?? (stop === undefined ? null : bare(stop));
  const nearJa = station?.name ?? (stop === undefined ? null : bare(stop));
  const facts = room.facts ?? {};
  const houseId = `m:${id}`;
  const access = accessOf(room, stations);
  const house: HouseRecord = {
    ...NO_PHOTOS_READ,
    houseId,
    sourceId: page.site ?? "member",
    duplicateOf: null,
    operator: room.advertiser ?? page.siteName ?? page.site ?? "Unknown",
    nameJa: nearJa === null ? what : `${nearJa}の${what}`,
    nameEn: nearEn === null ? what : `${what} near ${nearEn}`,
    url: room.url ?? page.sourceUrl ?? "",
    homeType: shared ? "share_house" : "apartment",
    localityId: null,
    lat: null,
    lon: null,
    access,
    yearBuilt: room.builtYear ?? null,
    yearRenovated: null,
    residents: null,
    showers: null,
    facilities: [],
    facts,
    sourceUpdatedOn: room.updatedOn,
    expiresAt: null,
  };
  const status = room.status === "full" ? "closed" : "open";
  const own = shared ? null : true;
  const record: RoomRecord = {
    ...NO_PHOTOS_READ,
    roomId: houseId,
    houseId,
    label: room.label,
    roomType: DORM_WORDS.test(words) ? "dorm" : shared ? "private" : "unit",
    layout: room.layout,
    sizeSqm: room.sizeSqm ?? (room.tatami === null ? null : room.tatami * SQM_PER_TATAMI),
    floor: room.floor ?? null,
    ownBath: own,
    ownToilet: own,
    ownKitchen: own,
    furnished: typeof facts.furnished === "boolean" ? facts.furnished : null,
    rentYen: room.rentYen,
    fees: { ...UNKNOWN_FEES, ...room.fees },
    rentTerms: [],
    minMonths: room.minMonths ?? null,
    maxMonths: null,
    termMonths: room.termMonths ?? null,
    availableFrom: room.availableFrom,
    status,
    bedrooms: (room.bedroomsTatami ?? []).map((tatami) => ({ tatami, ownDoor: null })),
    facts,
    previewUrl: room.previewUrl,
    advertiser: room.advertiser,
    advertUpdatedOn: room.updatedOn,
    twinOf: null,
    baitRisk: null,
    firstSeenAt: page.seenAt,
    lastSeenAt: page.seenAt,
    checkedAt: page.seenAt,
    checkResult: status,
    reportedGoneAt: null,
  };
  const told = { buildingName: room.buildingName ?? null, address: room.address };
  return { house, room: record, told };
}

const UPSERT = `
  INSERT INTO public.member_homes AS m
    (member_home_id, session_id, via, site, source_url, seen_at, home)
  SELECT r.id, $1::uuid, $2, $3, $4, $5::timestamptz, r.home
  FROM jsonb_to_recordset($6::jsonb) AS r(id uuid, home jsonb)
  ON CONFLICT (member_home_id) DO UPDATE SET
    via = EXCLUDED.via, site = EXCLUDED.site, source_url = EXCLUDED.source_url,
    seen_at = EXCLUDED.seen_at, updated_at = now(),
    home = jsonb_set(EXCLUDED.home, '{room,firstSeenAt}', m.home->'room'->'firstSeenAt')
      || CASE WHEN m.home ? 'screen' THEN jsonb_build_object('screen', m.home->'screen')
           ELSE '{}' END
  WHERE m.session_id = EXCLUDED.session_id AND m.seen_at <= EXCLUDED.seen_at
  RETURNING member_home_id AS id, xmax = 0 AS "isNew"
`;

function parseRooms(raw: readonly unknown[]): { rooms: ReadRoom[]; rejected: Added["leftOut"] } {
  const rooms: ReadRoom[] = [];
  const rejected: Added["leftOut"] = [];
  for (const item of raw) {
    const parsed = ReadRoomSchema.safeParse(item);
    if (parsed.success) {
      rooms.push(parsed.data);
    } else {
      const field = parsed.error.issues[0]?.path.join(".") || "row";
      rejected.push({ why: `unreadable ${field}`, text: JSON.stringify(item).slice(0, 200) });
    }
  }
  return { rooms, rejected };
}

// Call it inside a transaction: the lock, held to its end, keeps a take-down from passing it by.
export async function addHomes(db: DbPool, sessionId: string, input: unknown): Promise<Added> {
  const added = AddedSchema.parse(input);
  const site = added.sourceUrl === null ? null : siteFor(added.sourceUrl);
  const page: Page = {
    via: added.via,
    sourceUrl: added.sourceUrl,
    // A browser's clock may run ahead; nothing was seen later than now.
    seenAt: new Date(Math.min(Date.parse(added.seenAt), Date.now())).toISOString(),
    site: site?.id ?? (added.sourceUrl === null ? null : new URL(added.sourceUrl).hostname),
    siteName: site?.name ?? null,
  };
  const parsed = parseRooms(added.rooms);
  const checked = checkRooms(parsed.rooms);
  await db.query(`SELECT pg_advisory_xact_lock_shared(${BLOCK_LOCK})`);
  const blocks = await loadBlocks(homeDb(db));
  const listed = checked.rooms.filter(
    (room) => !blocks.hasHandedOver(page.site, page.sourceUrl, room),
  );
  const unlisted = checked.rooms.length - listed.length;
  const stations = await stationNames(db, listed);
  const rows = new Map(
    listed.map((room) => {
      const id = uuidFrom(`${sessionId}\n${sameHomeKey(room, page)}`);
      return [id, { id, home: toHome(id, room, page, stations) }];
    }),
  );
  if (rows.size > 0) {
    const saved = await rowsOf<{ id: string; isNew: boolean }>(db, UPSERT, [
      sessionId,
      page.via,
      page.site,
      page.sourceUrl,
      page.seenAt,
      JSON.stringify([...rows.values()]),
    ]);
    const operators = saved.flatMap(({ id, isNew }) => {
      const { house, room } = rows.get(id)!.home;
      return isNew && house.homeType === "share_house" ? (room.advertiser ?? []) : [];
    });
    await rowsOf(
      db,
      `DELETE FROM public.member_homes WHERE member_home_id IN (
         SELECT member_home_id FROM public.member_homes WHERE session_id = $1::uuid
         ORDER BY updated_at DESC, member_home_id OFFSET $2)`,
      [sessionId, MAX_KEPT],
    );
    // Only for a listing site: the address of any other page could say who shared it. What someone
    // pasted proves nothing about a site.
    if (site && page.via !== "paste")
      await countOperators(homeDb(db), { site: site.id, kind: "member" }, operators);
  }
  return {
    added: [...rows.keys()].map((id) => `m:${id}`),
    leftOut: [
      ...parsed.rejected,
      ...checked.rejected,
      ...Array<Added["leftOut"][number]>(unlisted).fill({ why: "no longer listed", text: "" }),
    ],
  };
}

interface Row {
  id: string;
  via: HandedOverVia;
  site: string | null;
  sourceUrl: string | null;
  seenAt: Date;
  // What the photos on the person's screen said, kept apart so reading the page again keeps it.
  home: { house: HouseRecord; room: RoomRecord; told: Told; screen?: PhotoReading };
}

// Older finds are still listed, with when they were seen; they only stop being picks.
export async function listMemberHomes(db: DbPool, sessionId: string): Promise<MemberHome[]> {
  const rows = await rowsOf<Row>(
    db,
    `SELECT member_home_id AS id, via, site, source_url AS "sourceUrl", seen_at AS "seenAt", home
     FROM public.member_homes WHERE session_id = $1::uuid
     ORDER BY seen_at DESC, member_home_id`,
    [sessionId],
  );
  return rows.map(({ id, via, site, sourceUrl, seenAt, home }) => ({
    id: `m:${id}`,
    via,
    site,
    sourceUrl,
    seenAt: seenAt.toISOString(),
    pickUntil: new Date(seenAt.getTime() + PICK_HOURS * 3_600_000).toISOString(),
    house: { ...home.house, ...home.screen },
    room: { ...home.room, ...home.screen },
    told: home.told,
  }));
}

// A later look with fewer photos of the inside, such as one halfway down a page, changes nothing.
export async function keepScreenReading(
  db: DbPool,
  sessionId: string,
  homeId: string,
  reading: PhotoReading,
): Promise<void> {
  await db.query(
    `UPDATE public.member_homes
     SET home = home || jsonb_build_object('screen', $3::jsonb), updated_at = now()
     WHERE session_id = $1::uuid AND 'm:' || member_home_id = $2
       AND COALESCE((home->'screen'->>'stylePhotos')::int, 0) <= $4::int`,
    [sessionId, homeId, JSON.stringify(reading), reading.stylePhotos],
  );
}
