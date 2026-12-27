import type { FeePrior, HouseRecord, RoomRecord, SourceRecord } from "../contracts/homes.js";
import type { Db } from "./open-page.js";

export interface CatalogRows {
  houses: HouseRecord[];
  rooms: RoomRecord[];
  // Always every enabled source, so a caller can drop the homes of one that was switched off.
  sources: SourceRecord[];
  feePriors: FeePrior[];
}

// A row saved by a slow transaction carries its start time, so look back a little.
const OVERLAP_MS = 30_000;

const iso = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

// Invented homes and real ones are never read together. A home with neither a neighbourhood nor a
// station that Matchi knows is outside the 23 wards, or can't be placed, so it can't be compared:
// its travel time would be unknown, and an unknown time never drops a home.
const LIVE_HOUSE = `s.enabled AND (s.kind = 'sample') = $2 AND (h.expires_at IS NULL OR h.expires_at > now())
  AND (h.locality_id IS NOT NULL OR h.access <> '[]'::jsonb)`;
// The nightly cleanup deletes these; until it runs they must not be read either.
const LIVE_ROOM = `(s.keep_hours IS NULL
  OR r.last_seen_at > now() - s.keep_hours * interval '1 hour')`;
// A changed room brings its whole house, because a house is replaced as one.
const CHANGED = `($1::timestamptz IS NULL OR h.house_id IN (
  SELECT c.house_id FROM public.houses c WHERE c.updated_at > $1
  UNION SELECT c.house_id FROM public.rooms c WHERE c.updated_at > $1))`;

const HOUSES_SQL = `
  SELECT h.house_id::text AS "houseId", h.source_id AS "sourceId",
    h.duplicate_of::text AS "duplicateOf", h.operator, h.name_ja AS "nameJa",
    h.name_en AS "nameEn", h.url, h.home_type AS "homeType", h.locality_id AS "localityId",
    ST_Y(h.point) AS lat, ST_X(h.point) AS lon, h.access, h.year_built AS "yearBuilt",
    h.year_renovated AS "yearRenovated", h.residents, h.showers, h.facilities, h.facts,
    h.style, h.word_scores AS "wordScores", h.style_photos AS "stylePhotos", h.condition,
    h.condition_sd AS "conditionSd", h.looks, h.source_updated_on::text AS "sourceUpdatedOn",
    ${iso("h.expires_at")} AS "expiresAt"
  FROM public.houses h JOIN public.listing_sources s USING (source_id)
  WHERE ${LIVE_HOUSE} AND ${CHANGED} ORDER BY h.house_id`;

const ROOMS_SQL = `
  SELECT r.room_id::text AS "roomId", r.house_id::text AS "houseId", r.label,
    r.room_type AS "roomType", r.layout, r.size_sqm AS "sizeSqm", r.floor,
    r.own_bath AS "ownBath", r.own_toilet AS "ownToilet", r.own_kitchen AS "ownKitchen",
    r.furnished, r.rent_yen AS "rentYen", r.fees, r.rent_terms AS "rentTerms",
    r.min_months AS "minMonths", r.max_months AS "maxMonths", r.term_months AS "termMonths",
    r.available_from::text AS "availableFrom", r.status, r.bedrooms, r.facts,
    r.style, r.word_scores AS "wordScores",
    CASE WHEN r.style IS NULL THEN 0 ELSE (SELECT count(*)::int FROM public.house_photos p
      WHERE p.room_id = r.room_id AND p.style IS NOT NULL) END AS "stylePhotos",
    r.condition, r.condition_sd AS "conditionSd", r.looks, r.preview_url AS "previewUrl",
    r.advertiser, r.advert_updated_on::text AS "advertUpdatedOn", r.twin_of::text AS "twinOf",
    r.bait_risk AS "baitRisk", ${iso("r.first_seen_at")} AS "firstSeenAt",
    ${iso("r.last_seen_at")} AS "lastSeenAt", ${iso("r.checked_at")} AS "checkedAt",
    r.check_result AS "checkResult", ${iso("r.reported_gone_at")} AS "reportedGoneAt"
  FROM public.rooms r JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id)
  WHERE ${LIVE_HOUSE} AND ${LIVE_ROOM} AND ${CHANGED} ORDER BY r.room_id`;

const SOURCES_SQL = `
  SELECT source_id AS "sourceId", name, url, kind, still_free AS "stillFree",
    gone_tau_days AS "goneTauDays", check_max_age_minutes AS "checkMaxAgeMinutes",
    photo_display AS "photoDisplay"
  FROM public.listing_sources WHERE enabled AND (kind = 'sample') = $1 ORDER BY source_id`;

export const FEE_PRIORS_SQL = `
  SELECT home_type AS "homeType", fee, p_zero AS "pZero", median_yen AS "medianYen",
    median_rent_months AS "medianRentMonths", sigma, n, NULL AS "sourceId"
  FROM public.fee_priors
  UNION ALL
  SELECT home_type, fee, p_zero, median_yen, median_rent_months, sigma, n, source_id
  FROM public.source_fee_priors
  ORDER BY "homeType", fee, "sourceId"`;

// What ranking needs, for the API and the worker alike.
export async function loadCatalogRows(
  db: Db,
  { since, sample = false }: { since?: Date; sample?: boolean } = {},
): Promise<CatalogRows> {
  const from = since ? new Date(since.getTime() - OVERLAP_MS) : null;
  const [houses, rooms, sources, feePriors] = await Promise.all([
    db.query(HOUSES_SQL, [from, sample]),
    db.query(ROOMS_SQL, [from, sample]),
    db.query(SOURCES_SQL, [sample]),
    db.query(FEE_PRIORS_SQL),
  ]);
  return {
    houses: houses.rows as HouseRecord[],
    rooms: rooms.rows as RoomRecord[],
    sources: sources.rows as SourceRecord[],
    feePriors: feePriors.rows as FeePrior[],
  };
}
