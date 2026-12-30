import {
  UNKNOWN_FEES,
  withDerivedFacts,
  type AreaFeatures,
  type FactValues,
  type Fees,
  type HomeCard,
  type HomeConfirmed,
  type HomeDetail,
  type HomeKind,
  type HomeTerms,
  type HouseRecord,
  type Look,
  type PhotoDisplay,
  type RoomRecord,
  type RoomType,
  type SourceRecord,
  type StationAccess,
  isNoPhoto,
} from "@tokyo/shared";
import type { Station } from "@tokyo/shared/server";

import type { Config } from "../config.js";
import { rowsOf, type DbPool } from "../db.js";
import type { MemberHome } from "./member-homes.js";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const ADVERT_FRESH_MS = 7 * DAY_MS;
const PLAN = "floor_plan";
const INSIDE = ["room", "lounge", "kitchen", "bath"];
const PHOTOS_SHOWN = 30;
const HISTORY_SHOWN = 30;

type CardPhotos = Config["CARD_PHOTOS"];

export interface Places {
  stations: ReadonlyMap<string, Station>;
  areas: ReadonlyMap<string, AreaFeatures>;
}

export interface CardsDeps {
  pool: DbPool;
  sample: boolean;
  cardPhotos: CardPhotos;
}

export interface CardRef {
  houseId: string;
  // Null picks the cheapest room that is free.
  roomId: string | null;
}

type HouseFields = Pick<
  HouseRecord,
  | "houseId"
  | "operator"
  | "nameJa"
  | "nameEn"
  | "url"
  | "homeType"
  | "localityId"
  | "lat"
  | "lon"
  | "access"
  | "yearBuilt"
>;
type RoomFields = Pick<
  RoomRecord,
  | "roomId"
  | "roomType"
  | "layout"
  | "sizeSqm"
  | "floor"
  | "furnished"
  | "advertiser"
  | "advertUpdatedOn"
  | "status"
  | "availableFrom"
  | "previewUrl"
  | "checkResult"
>;

// A stored home as Postgres gives it, or one the person handed over in the same shape.
interface CardRow extends HouseFields, RoomFields {
  source: SourceRecord;
  precision: HomeCard["precision"];
  houseFacts: FactValues;
  roomFacts: FactValues;
  houseLooks: Look[];
  roomLooks: Look[];
  hasInsidePhoto: boolean;
  photoUrl: string | null;
  photoCredit: string | null;
  lastSeenAt: Date;
  checkedAt: Date | null;
  reportedGoneAt: Date | null;
  // Set when somebody else passed this home on, so the person did not open its page.
  passedOn: boolean;
  isCrawled: boolean;
  // Set when its figures came off a screenshot and the person confirmed them.
  toldByPerson: boolean;
}

// Invented homes never answer for real ones, nor a source that is off, nor a home past its time.
export const MAY_SHOW = `s.enabled AND (s.kind = 'sample') = $1
  AND (h.expires_at IS NULL OR h.expires_at > now())`;
export const ROOM_KEPT = `(s.keep_hours IS NULL
  OR r.last_seen_at > now() - s.keep_hours * interval '1 hour')`;
const PHOTO_OF_ROOM = `p.house_id = h.house_id AND (p.room_id IS NULL OR p.room_id = r.room_id)`;

const CARDS_SQL = `
  SELECT h.house_id::text AS "houseId", h.operator, h.name_ja AS "nameJa", h.name_en AS "nameEn",
    h.url, h.home_type AS "homeType", h.locality_id AS "localityId", ST_Y(h.point) AS lat,
    ST_X(h.point) AS lon, h.point_precision AS precision, h.access, h.year_built AS "yearBuilt",
    h.facts AS "houseFacts", h.looks AS "houseLooks",
    r.room_id::text AS "roomId", r.room_type AS "roomType", r.layout, r.size_sqm AS "sizeSqm",
    r.floor, r.furnished, r.advertiser, r.advert_updated_on::text AS "advertUpdatedOn", r.status,
    r.available_from::text AS "availableFrom", r.preview_url AS "previewUrl",
    r.check_result AS "checkResult", r.facts AS "roomFacts", r.looks AS "roomLooks",
    r.last_seen_at AS "lastSeenAt", r.checked_at AS "checkedAt",
    r.reported_gone_at AS "reportedGoneAt", false AS "passedOn", false AS "toldByPerson",
    s.door = 'stored' AS "isCrawled",
    (r.style IS NOT NULL OR h.style_photos > 0 OR EXISTS (
      SELECT 1 FROM public.house_photos p WHERE ${PHOTO_OF_ROOM} AND p.room_type = ANY($4::text[])
    )) AS "hasInsidePhoto",
    photo.url AS "photoUrl", photo.credit AS "photoCredit",
    json_build_object('sourceId', s.source_id, 'name', s.name, 'url', s.url, 'kind', s.kind,
      'stillFree', s.still_free, 'goneTauDays', s.gone_tau_days,
      'checkMaxAgeMinutes', s.check_max_age_minutes, 'photoDisplay', s.photo_display) AS source
  FROM unnest($2::bigint[], $3::bigint[]) AS asked (house_id, room_id)
  JOIN public.houses h ON h.house_id = asked.house_id
  JOIN public.listing_sources s USING (source_id)
  JOIN LATERAL (
    SELECT r.* FROM public.rooms r
    WHERE r.house_id = h.house_id AND (asked.room_id IS NULL OR r.room_id = asked.room_id)
      AND ${ROOM_KEPT}
    ORDER BY r.status = 'open' DESC, r.rent_yen NULLS LAST, r.room_id LIMIT 1
  ) r ON true
  LEFT JOIN LATERAL (
    SELECT p.url, p.credit FROM public.house_photos p
    WHERE ${PHOTO_OF_ROOM} AND (p.room_type IS NULL OR p.room_type = ANY($4::text[]))
    ORDER BY array_position($4::text[], p.room_type) NULLS LAST, p.photo_id LIMIT 1
  ) photo ON true
  WHERE ${MAY_SHOW}`;

const isWebAddress = (url: string | null): url is string =>
  url !== null && /^https?:\/\//i.test(url) && URL.canParse(url);

const LAYOUT = /^\d{1,2}(?:R|S?[LDK]{1,3}(?:\+\d?S)?)$/;

function tidyLayout(layout: string | null): string | null {
  const tidy = layout?.normalize("NFKC").toUpperCase().replace(/\s+/g, "") ?? "";
  if (tidy.includes("ワンルーム")) return "1R";
  return LAYOUT.test(tidy) ? tidy : null;
}

const ROOM_WORDS: Record<RoomType, [en: string, ja: string]> = {
  private: ["Private room", "個室"],
  shared: ["Shared room", "相部屋"],
  dorm: ["Dorm bed", "ドミトリー"],
  unit: ["Home", "お部屋"],
};
const HOME_WORDS: Record<HomeKind, [en: string, ja: string]> = {
  share_house: ["Room", "お部屋"],
  apartment: ["Apartment", "マンション・アパート"],
  house: ["House", "一戸建て"],
};

const nearestStop = (access: readonly StationAccess[]): StationAccess | null =>
  access.reduce<StationAccess | null>(
    (best, stop) => (best && best.walkMinutes <= stop.walkMinutes ? best : stop),
    null,
  );

function neutralName(row: CardRow, station: Station | undefined, area: AreaFeatures | undefined) {
  const layout = tidyLayout(row.layout);
  const isRoom = row.homeType === "share_house" && row.roomType !== "unit";
  const [en, ja] = isRoom ? ROOM_WORDS[row.roomType] : HOME_WORDS[row.homeType];
  const what = { en: isRoom ? en : (layout ?? en), ja: isRoom ? ja : (layout ?? ja) };
  if (station) {
    const near = station.nameJa.replace(/駅$/, "");
    return {
      name: `${what.en} near ${station.nameEn || near}`,
      nameJa: `${near}駅近くの${what.ja}`,
    };
  }
  if (area) return { name: `${what.en} in ${area.name_en ?? area.name_ja}`, nameJa: null };
  return { name: what.en, nameJa: null };
}

const isName = (name: string | null): name is string =>
  name !== null && /[\p{L}\p{N}]/u.test(name) && !/[*＊●○〇]{2}/.test(name);

function namesOf(row: CardRow, station: Station | undefined, area: AreaFeatures | undefined) {
  const { kind } = row.source;
  const isOwnTitle = kind !== "portal" && kind !== "member";
  const [english, japanese] = [row.nameEn, row.nameJa].map((name) => name?.trim() ?? null);
  if (!isOwnTitle || !(isName(english!) || isName(japanese!)))
    return neutralName(row, station, area);
  const name = isName(english!) ? english : japanese!;
  return { name, nameJa: isName(japanese!) && japanese !== name ? japanese : null };
}

const isClosed = (row: CardRow): boolean =>
  row.status === "closed" ||
  (row.checkResult === "closed" && !(row.checkedAt !== null && row.checkedAt < row.lastSeenAt));

// Who said the home is there, how, and when. In doubt it says less.
export function confirmedOf(row: CardRow, now: number): HomeConfirmed {
  const { source, checkedAt, lastSeenAt, reportedGoneAt } = row;
  const { kind, name: by } = source;
  const passedAt = row.checkResult === "open" ? checkedAt : null;
  if (reportedGoneAt && !(passedAt && passedAt > reportedGoneAt)) {
    return { by, kind, how: "reported_gone", at: reportedGoneAt.toISOString() };
  }
  const closed = isClosed(row);
  const said = passedAt && passedAt > lastSeenAt ? passedAt : lastSeenAt;
  const at = (closed && row.checkResult === "closed" && checkedAt ? checkedAt : said).toISOString();
  const isWithin = (limit: number): boolean => now - Date.parse(at) <= limit;
  const stale: HomeConfirmed = { by, kind, how: "stale", at };
  if (row.status === "unknown") return stale;
  switch (kind) {
    case "owner":
    case "sample":
      return isWithin(source.checkMaxAgeMinutes * MINUTE_MS)
        ? { by, kind, how: "owner_page", at }
        : stale;
    case "member":
      if (!isWithin(DAY_MS)) return stale;
      if (row.toldByPerson) return { by, kind, how: "told_by_you", at };
      return { by, kind, how: row.passedOn ? "portal_only" : "you_opened", at };
    case "agent":
    case "portal": {
      if (!isWithin(DAY_MS)) return stale;
      const updatedOn = row.advertUpdatedOn;
      const isFresh = updatedOn !== null && now - Date.parse(updatedOn) <= ADVERT_FRESH_MS;
      if (row.homeType === "share_house" || !row.advertiser || !isFresh || closed) {
        return { by, kind, how: "portal_only", at };
      }
      return { by: row.advertiser, kind, how: "agent_advert", at: updatedOn };
    }
  }
}

function statusOf(row: CardRow, now: number): HomeCard["status"] {
  if (isClosed(row)) return "just_closed";
  return row.availableFrom !== null && Date.parse(row.availableFrom) > now ? "soon" : "open";
}

// Whether a card may load pictures from this site, and which.
export function photosAllowed(
  cardPhotos: CardPhotos,
  display: PhotoDisplay,
): "none" | "preview" | "all" {
  if (cardPhotos === "off" || display === "none") return "none";
  if (cardPhotos === "owner" || display === "full") return "all";
  return display === "preview" ? "preview" : "none";
}

const isPhoto = (url: string | null): url is string => isWebAddress(url) && !isNoPhoto(url);

function photoOf(row: CardRow, cardPhotos: CardPhotos): HomeCard["photo"] {
  const allowed = photosAllowed(cardPhotos, row.source.photoDisplay);
  if (allowed === "none") return null;
  const url = [row.previewUrl, allowed === "all" ? row.photoUrl : null].find(isPhoto);
  return url ? { url, credit: row.photoCredit ?? row.source.name } : null;
}

const numberFact = (value: boolean | number | undefined): number | null =>
  typeof value === "number" ? value : null;

function placeOf(row: CardRow, station: Station | undefined) {
  if (row.lat !== null && row.lon !== null) {
    return { lat: row.lat, lon: row.lon, precision: row.precision ?? "station" };
  }
  if (station) return { lat: station.lat, lon: station.lon, precision: "station" as const };
  return { lat: null, lon: null, precision: null };
}

// A site that only passes adverts on does not run the home.
function operatorOf({ operator, source }: CardRow): string | null {
  const name = operator.trim();
  const isSiteItself = name === source.name && ["portal", "member"].includes(source.kind);
  return name === "" || name === "Unknown" || isSiteItself ? null : name;
}

function cardOf(row: CardRow, places: Places, cardPhotos: CardPhotos, now: number): HomeCard {
  const { source } = row;
  const stop = nearestStop(row.access);
  const station = stop ? places.stations.get(stop.stationGroupId) : undefined;
  const area = row.localityId === null ? undefined : places.areas.get(row.localityId);
  const furnished = row.furnished === null ? {} : { furnished: row.furnished };
  const stated: FactValues = { ...row.houseFacts, ...row.roomFacts, ...furnished };
  const facts = withDerivedFacts(stated, row.floor);
  const operator = operatorOf(row);
  return {
    houseId: row.houseId,
    roomId: row.roomId,
    sample: source.kind === "sample",
    ...namesOf(row, station, area),
    homeType: row.homeType,
    roomType: row.roomType,
    layout: tidyLayout(row.layout) ?? row.layout,
    sizeSqm: row.sizeSqm ?? numberFact(facts.size_sqm),
    floor: row.floor ?? numberFact(facts.floor),
    yearBuilt: row.yearBuilt ?? numberFact(facts.built_year),
    areaName: area ? (area.name_en ?? area.name_ja) : null,
    stationName: station ? station.nameEn || station.nameJa : null,
    walkMinutes: stop?.walkMinutes ?? numberFact(facts.walk_minutes),
    ...placeOf(row, station),
    sourceName: source.name,
    sourceUrl: isWebAddress(row.url) ? row.url : source.url,
    operator,
    photo: photoOf(row, cardPhotos),
    photoDisplay: source.photoDisplay,
    confirmed: confirmedOf(row, now),
    status: statusOf(row, now),
    checking: false,
    isCrawled: row.isCrawled,
    looks: row.roomLooks.length > 0 ? row.roomLooks : row.houseLooks,
    hasInsidePhoto: row.hasInsidePhoto,
    facts,
  };
}

export async function storedCards(
  deps: CardsDeps,
  refs: readonly CardRef[],
  places: Places,
): Promise<HomeCard[]> {
  if (refs.length === 0) return [];
  const rows = await rowsOf<CardRow>(deps.pool, CARDS_SQL, [
    deps.sample,
    refs.map((ref) => ref.houseId),
    refs.map((ref) => ref.roomId),
    INSIDE,
  ]);
  const now = Date.now();
  return rows.map((row) => cardOf(row, places, deps.cardPhotos, now));
}

// A handed-over page's pictures are not kept, so its card has at most the preview.
export function handedOverCard(
  home: MemberHome,
  source: SourceRecord,
  places: Places,
  cardPhotos: CardPhotos,
): HomeCard {
  const { house, room } = home;
  const row: CardRow = {
    ...house,
    ...room,
    source,
    precision: null,
    houseFacts: house.facts,
    roomFacts: room.facts,
    houseLooks: house.looks,
    roomLooks: room.looks,
    hasInsidePhoto: room.style !== null,
    photoUrl: null,
    photoCredit: null,
    lastSeenAt: new Date(home.seenAt),
    checkedAt: room.checkedAt === null ? null : new Date(room.checkedAt),
    reportedGoneAt: room.reportedGoneAt === null ? null : new Date(room.reportedGoneAt),
    isCrawled: false,
    passedOn: home.via === "mail" || home.via === "agent",
    toldByPerson: home.via === "photo",
  };
  const card = cardOf(row, places, cardPhotos, Date.now());
  if (home.via !== "extension") return card;
  return { ...card, screenPhotos: Math.max(house.stylePhotos, room.stylePhotos) };
}

export type DetailParts = Pick<
  HomeDetail,
  "fees" | "photos" | "rooms" | "history" | "planUrl" | "terms"
>;

const opensOn = (availableFrom: string | null, now: number): string | null =>
  availableFrom !== null && Date.parse(availableFrom) > now ? availableFrom : null;

const termsOf = ({ availableFrom, minMonths, maxMonths, termMonths }: HomeTerms): HomeTerms => ({
  availableFrom,
  minMonths,
  maxMonths,
  termMonths,
});
const NO_TERMS: HomeTerms = {
  availableFrom: null,
  minMonths: null,
  maxMonths: null,
  termMonths: null,
};

export const handedOverDetail = ({ room }: MemberHome): DetailParts => ({
  fees: { ...UNKNOWN_FEES, ...room.fees },
  photos: [],
  rooms:
    room.status === "closed"
      ? []
      : [
          {
            roomId: room.roomId,
            label: room.label,
            rentYen: room.rentYen,
            opensOn: opensOn(room.availableFrom, Date.now()),
          },
        ],
  history: [],
  planUrl: null,
  terms: termsOf(room),
});

interface PhotoRow {
  photoId: string;
  url: string;
  roomType: string | null;
  credit: string | null;
}

export async function storedDetail(deps: CardsDeps, card: HomeCard): Promise<DetailParts> {
  const ids = [card.houseId, card.roomId];
  const [rooms, photos, history] = await Promise.all([
    rowsOf<HomeDetail["rooms"][number] & HomeTerms & { fees: Fees; status: string }>(
      deps.pool,
      `SELECT r.room_id::text AS "roomId", r.label, r.rent_yen AS "rentYen", r.fees, r.status,
         r.available_from::text AS "opensOn", r.available_from::text AS "availableFrom",
         r.min_months AS "minMonths", r.max_months AS "maxMonths", r.term_months AS "termMonths"
       FROM public.rooms r JOIN public.houses h USING (house_id)
       JOIN public.listing_sources s USING (source_id)
       WHERE r.house_id = $1 AND ${ROOM_KEPT} AND (r.room_id = $2 OR (r.status = 'open'
         AND (r.check_result IS DISTINCT FROM 'closed' OR r.checked_at < r.last_seen_at)))
       ORDER BY r.rent_yen NULLS LAST, r.room_id`,
      ids,
    ),
    rowsOf<PhotoRow>(
      deps.pool,
      `SELECT photo_id::text AS "photoId", url, room_type AS "roomType", credit
       FROM public.house_photos WHERE house_id = $1 AND (room_id IS NULL OR room_id = $2)
       ORDER BY room_type = '${PLAN}' DESC NULLS LAST, photo_id LIMIT ${PHOTOS_SHOWN + 1}`,
      ids,
    ),
    rowsOf<{ at: Date; status: string; rentYen: number | null }>(
      deps.pool,
      `SELECT at, status, rent_yen AS "rentYen" FROM public.room_changes
       WHERE room_id = $1 ORDER BY at DESC LIMIT ${HISTORY_SHOWN}`,
      [card.roomId],
    ),
  ]);
  const now = Date.now();
  const allowed = photosAllowed(deps.cardPhotos, card.photoDisplay);
  const plan = photos.find((photo) => photo.roomType === PLAN && isWebAddress(photo.url));
  const own = rooms.find((room) => room.roomId === card.roomId);
  return {
    fees: { ...UNKNOWN_FEES, ...own?.fees },
    photos: photos
      .filter((photo) => photo.roomType !== PLAN && !isNoPhoto(photo.url))
      .map(({ photoId, url, roomType, credit }) => ({
        photoId,
        url: allowed === "all" && isWebAddress(url) ? url : null,
        roomType,
        credit: credit ?? card.sourceName,
      })),
    rooms: rooms
      .filter((room) => room.status === "open")
      .map(({ roomId, label, rentYen, opensOn: from }) => ({
        roomId,
        label,
        rentYen,
        opensOn: opensOn(from, now),
      })),
    history: history.map(({ at, status, rentYen }) => ({ at: at.toISOString(), status, rentYen })),
    // A link to the site's own file, which is not loaded into the page.
    planUrl: plan && card.photoDisplay !== "none" ? plan.url : null,
    terms: own ? termsOf(own) : NO_TERMS,
  };
}
