import type { SourceKind } from "@tokyo/shared";
import type { Pool } from "pg";

import { usualRents, type PricedRoom } from "./expected-rent.js";

// The gate asks for a fresh check from here up.
export const BAIT_RISK = 0.5;

// Guesses, to be refitted against live checks once 200 flagged rooms have been checked. The most
// that a low price adds stays below the start, so a home is never bait for being cheap alone.
const START = -3;
const PER_SPREAD_BELOW = 1.2;
const MOST_SPREADS = 2.4;
const WEIGHTS = {
  severalAgencies: 0.5,
  stale: 1,
  photosReused: 1.5,
  saysLess: 0.5,
  ownersPage: -1.5,
} as const;

export type BaitSign = keyof typeof WEIGHTS;

// One flat with two agencies is ordinary letting.
const MANY_AGENCIES = 3;
const STALE_DAYS = 7;
const CHEAPER_ADVERT = 0.1;
// A picture on more buildings than this is a stand-in, not a photo of a home.
const STOCK_PHOTO_BUILDINGS = 4;
const UNCHANGED = 0.005;

export interface TrustRoom extends PricedRoom {
  advertId: string;
  sourceKind: SourceKind;
  advertiser: string | null;
  floor: number | null;
  daysSinceUpdate: number | null;
  photos: readonly string[];
  baitRisk: number | null;
}

export interface Bait {
  risk: number;
  usualYen: number | null;
  spreadsBelow: number;
  signs: BaitSign[];
}

interface StoredRoom extends Omit<TrustRoom, "facts" | "monthlyYen"> {
  monthlyYen: number | null;
  age: number | null;
  walk: number | null;
  bedrooms: number | null;
  yes: string[];
}

// Facts that move a price and that adverts state often enough to learn from.
const PRICE_FACTS = [
  "separate_bath_toilet",
  "auto_lock",
  "lift",
  "delivery_box",
  "reheating_bath",
  "bathroom_dryer",
  "furnished",
  "corner",
  "fixed_term",
] as const;

const ROOMS_SQL = `
  SELECT r.room_id::text AS "roomId", h.home_type AS kind, h.source_id AS "sourceId",
    s.kind AS "sourceKind", l.ward_code AS ward, h.locality_id AS locality,
    r.rent_yen + coalesce((r.fees->'common'->>'yen')::int, 0) AS "monthlyYen",
    r.size_sqm AS "sizeSqm", r.floor,
    extract(year FROM now())::int - h.year_built AS age,
    (SELECT min((a->>'walkMinutes')::float8) FROM jsonb_array_elements(h.access) a) AS walk,
    substring(r.layout FROM '^[0-9]+')::int AS bedrooms,
    ARRAY(SELECT f.key FROM jsonb_each(h.facts || r.facts) f
      WHERE f.key = ANY($1::text[]) AND f.value = 'true') AS yes,
    coalesce(r.twin_of, r.room_id)::text AS "advertId",
    coalesce(h.duplicate_of, h.house_id)::text AS "buildingId",
    r.advertiser, current_date - r.advert_updated_on AS "daysSinceUpdate",
    ARRAY(SELECT coalesce(p.sha256, p.url) FROM public.house_photos p
      WHERE p.room_id = r.room_id AND p.room_type IS DISTINCT FROM 'floor_plan') AS photos,
    r.bait_risk AS "baitRisk"
  FROM public.rooms r JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id)
  LEFT JOIN public.localities l USING (locality_id)
  WHERE s.enabled AND s.kind <> 'sample' AND (h.expires_at IS NULL OR h.expires_at > now())
  ORDER BY r.room_id`;

export async function trustRooms(db: Pool): Promise<TrustRoom[]> {
  const { rows } = await db.query<StoredRoom>(ROOMS_SQL, [PRICE_FACTS]);
  return rows.map(({ age, walk, bedrooms, yes, ...room }) => ({
    ...room,
    monthlyYen: room.monthlyYen ?? NaN,
    facts: [
      ...[age, age && age ** 2, walk, room.floor, bedrooms].map((value) => value ?? NaN),
      // A flat over several floors, or a row house, often gives none and costs less.
      Number(room.floor === null),
      ...PRICE_FACTS.map((fact) => Number(yes.includes(fact))),
    ],
  }));
}

function groupBy<K>(rooms: readonly TrustRoom[], keyOf: (room: TrustRoom) => K) {
  const groups = new Map<K, TrustRoom[]>();
  for (const room of rooms) {
    const group = groups.get(keyOf(room));
    if (group) group.push(room);
    else groups.set(keyOf(room), [room]);
  }
  return groups;
}

// Photos that also show a home in another building.
function reusedPhotos(rooms: readonly TrustRoom[]): Set<string> {
  const buildings = new Map<string, Set<string>>();
  for (const { photos, buildingId } of rooms) {
    for (const photo of photos) {
      buildings.set(photo, (buildings.get(photo) ?? new Set()).add(buildingId));
    }
  }
  return new Set(
    [...buildings]
      .filter(([, { size }]) => size > 1 && size <= STOCK_PHOTO_BUILDINGS)
      .map(([photo]) => photo),
  );
}

// Sites whose adverts mostly give the floor, so that leaving it out says something.
function sitesGivingFloor(rooms: readonly TrustRoom[]): Set<string> {
  const sites = groupBy(rooms, (room) => room.sourceId);
  return new Set(
    [...sites]
      .filter(([, on]) => on.filter((room) => room.floor !== null).length * 2 > on.length)
      .map(([sourceId]) => sourceId),
  );
}

const middle = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

function isOutOfDate(room: TrustRoom, adverts: readonly TrustRoom[]): boolean {
  if ((room.daysSinceUpdate ?? 0) > STALE_DAYS) return true;
  const others = adverts.filter((other) => other !== room && other.monthlyYen > 0);
  if (others.length === 0) return false;
  return room.monthlyYen < (1 - CHEAPER_ADVERT) * middle(others.map((other) => other.monthlyYen));
}

export function riskOf(spreadsBelow: number, signs: readonly BaitSign[]): number {
  const cheap = Math.min(MOST_SPREADS, Math.max(0, spreadsBelow));
  const sum = signs.reduce(
    (total, sign) => total + WEIGHTS[sign],
    START + PER_SPREAD_BELOW * cheap,
  );
  return 1 / (1 + Math.exp(-sum));
}

export function baitRisks(rooms: readonly TrustRoom[]): Map<string, Bait> {
  const usual = usualRents(rooms.filter((room) => room.monthlyYen > 0));
  const byAdvert = groupBy(rooms, (room) => room.advertId);
  const reused = reusedPhotos(rooms);
  const giveFloor = sitesGivingFloor(rooms);
  const signsOf = (room: TrustRoom): BaitSign[] => {
    // Whoever lets the room sets its price, so what makes an advert doubtful does not apply.
    if (room.sourceKind === "owner") return ["ownersPage"];
    const adverts = byAdvert.get(room.advertId)!;
    const agencies = new Set(adverts.flatMap(({ advertiser }) => advertiser ?? []));
    const seen: Record<Exclude<BaitSign, "ownersPage">, boolean> = {
      severalAgencies: agencies.size >= MANY_AGENCIES,
      stale: isOutOfDate(room, adverts),
      photosReused: room.photos.some((photo) => reused.has(photo)),
      saysLess: room.floor === null && giveFloor.has(room.sourceId),
    };
    return (Object.keys(seen) as (keyof typeof seen)[]).filter((sign) => seen[sign]);
  };
  return new Map(
    rooms.map((room) => {
      const { usualYen = null, spreadsBelow = 0 } = usual.get(room.roomId) ?? {};
      const signs = signsOf(room);
      return [room.roomId, { risk: riskOf(spreadsBelow, signs), usualYen, spreadsBelow, signs }];
    }),
  );
}

export interface Scored {
  rooms: number;
  changed: number;
  flagged: number;
}

export async function scoreBait(db: Pool): Promise<Scored> {
  const rooms = await trustRooms(db);
  const risks = baitRisks(rooms);
  const changed = rooms.filter(
    ({ roomId, baitRisk }) =>
      baitRisk === null || Math.abs(baitRisk - risks.get(roomId)!.risk) > UNCHANGED,
  );
  await db.query(
    `UPDATE public.rooms r SET bait_risk = c.risk, updated_at = now()
     FROM unnest($1::bigint[], $2::real[]) AS c (id, risk) WHERE r.room_id = c.id`,
    [
      changed.map(({ roomId }) => roomId),
      changed.map(({ roomId }) => Number(risks.get(roomId)!.risk.toFixed(3))),
    ],
  );
  const flagged = [...risks.values()].filter(({ risk }) => risk >= BAIT_RISK).length;
  return { rooms: rooms.length, changed: changed.length, flagged };
}
