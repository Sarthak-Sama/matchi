// pnpm homes:seed-sample [--fee-priors]
// Invented homes for a LOCAL database. --fee-priors writes only the hand-set
// priors, which production uses too.
import { feeSummary } from "@tokyo/shared";
import type { FeePrior, HouseRecord, RoomRecord, SourceRecord } from "@tokyo/shared";
import type { PoolClient } from "pg";

import { runIfMain } from "../lib/cli.js";
import { assertLocalDatabaseUrl, withPool, withTransaction } from "../lib/db.js";
import { FEE_PRIORS, makeSampleHomes } from "./sample/index.js";
import type { SampleHomes, SampleLocality, SampleStation } from "./sample/index.js";

const HOUSES = 1000;
const SEED = 20261226;
const BATCH = 2000;

export async function loadSampleGeography(
  db: Pick<PoolClient, "query">,
): Promise<{ localities: SampleLocality[]; stations: SampleStation[] }> {
  const localities = await db.query<SampleLocality>(`
    SELECT l.locality_id AS "localityId", ST_Y(l.centroid) AS lat, ST_X(l.centroid) AS lon,
      a.centrality_minutes AS "centralMinutes", f.land_value_yen_per_sqm AS "priceLevel",
      l.population
    FROM public.localities l
    LEFT JOIN public.locality_access a USING (locality_id)
    LEFT JOIN agent.area_features f USING (locality_id)
    ORDER BY l.locality_id`);
  const stations = await db.query<SampleStation>(`
    SELECT station_group_id AS "stationGroupId", ST_Y(point) AS lat, ST_X(point) AS lon
    FROM public.station_groups
    ORDER BY station_group_id`);
  return { localities: localities.rows, stations: stations.rows };
}

// Fitted priors (n > 0) are never overwritten by guesses.
export async function upsertFeePriors(
  db: Pick<PoolClient, "query">,
  priors: readonly FeePrior[],
): Promise<void> {
  await db.query(
    `INSERT INTO public.fee_priors AS f
       (home_type, fee, p_zero, median_yen, median_rent_months, sigma, n)
     SELECT "homeType", fee, "pZero", "medianYen", "medianRentMonths", sigma, n
     FROM jsonb_to_recordset($1::jsonb) AS x("homeType" text, fee text, "pZero" real,
       "medianYen" int, "medianRentMonths" real, sigma real, n int)
     ON CONFLICT (home_type, fee) DO UPDATE SET p_zero = excluded.p_zero,
       median_yen = excluded.median_yen, median_rent_months = excluded.median_rent_months,
       sigma = excluded.sigma
     WHERE f.n = 0`,
    [JSON.stringify(priors)],
  );
}

async function inBatches<Row>(
  rows: readonly unknown[],
  insert: (json: string) => Promise<{ rows: Row[] }>,
): Promise<Row[]> {
  const returned: Row[] = [];
  for (let from = 0; from < rows.length; from += BATCH) {
    returned.push(...(await insert(JSON.stringify(rows.slice(from, from + BATCH)))).rows);
  }
  return returned;
}

async function replaceSources(db: PoolClient, sources: readonly SourceRecord[]): Promise<void> {
  await db.query(`DELETE FROM public.houses WHERE source_id IN
    (SELECT source_id FROM public.listing_sources WHERE kind = 'sample')`);
  await db.query(`DELETE FROM public.listing_sources WHERE kind = 'sample'`);
  await db.query(
    `INSERT INTO public.listing_sources (source_id, name, url, kind, door, permission,
       still_free, gone_tau_days, check_max_age_minutes, photo_display, enabled)
     SELECT "sourceId", name, url, 'sample', 'stored', 'sample',
       "stillFree", "goneTauDays", "checkMaxAgeMinutes", "photoDisplay", true
     FROM jsonb_to_recordset($1::jsonb) AS x("sourceId" text, name text, url text,
       "stillFree" real, "goneTauDays" real, "checkMaxAgeMinutes" int, "photoDisplay" text)`,
    [JSON.stringify(sources)],
  );
}

const HOUSE_SQL = `
  INSERT INTO public.houses (source_id, source_key, operator, name_ja, name_en, url, home_type,
    point, point_precision, locality_id, access, year_built, year_renovated, residents, showers,
    facilities, facts, style, style_space, style_photos, condition, condition_sd, looks,
    source_updated_on)
  SELECT "sourceId", "houseId", operator, "nameJa", "nameEn", url, "homeType",
    ST_SetSRID(ST_MakePoint(lon, lat), 4326), 'town', "localityId", access, "yearBuilt",
    "yearRenovated", residents, showers,
    ARRAY(SELECT jsonb_array_elements_text(facilities)), facts,
    CASE WHEN jsonb_typeof(style) = 'array'
      THEN ARRAY(SELECT jsonb_array_elements_text(style)::real) END,
    CASE WHEN jsonb_typeof(style) = 'array' THEN 'sample' END,
    "stylePhotos", condition, "conditionSd", looks, "sourceUpdatedOn"
  FROM jsonb_to_recordset($1::jsonb) AS x("sourceId" text, "houseId" text, operator text,
    "nameJa" text, "nameEn" text, url text, "homeType" text, lat float8, lon float8,
    "localityId" text, access jsonb, "yearBuilt" int, "yearRenovated" int, residents int,
    showers int, facilities jsonb, facts jsonb, style jsonb, "stylePhotos" int, condition real,
    "conditionSd" real, looks jsonb, "sourceUpdatedOn" date)
  RETURNING house_id AS id, source_key AS key`;

const ROOM_SQL = `
  INSERT INTO public.rooms (house_id, source_key, label, room_type, layout, size_sqm, floor,
    own_bath, own_toilet, own_kitchen, furnished, rent_yen, fees, rent_terms, monthly_known_yen,
    sunk_known_yen, cash_known_yen, unknown_fees, min_months, max_months, term_months,
    available_from, status, bedrooms, facts, style, condition, condition_sd, looks, advertiser,
    advert_updated_on, bait_risk, first_seen_at, last_seen_at, checked_at, check_result)
  SELECT "houseRow", "roomId", label, "roomType", layout, "sizeSqm", floor,
    "ownBath", "ownToilet", "ownKitchen", furnished, "rentYen", fees, "rentTerms",
    "monthlyKnownYen", "sunkKnownYen", "cashKnownYen", "unknownFees", "minMonths", "maxMonths",
    "termMonths", "availableFrom", status, bedrooms, facts,
    CASE WHEN jsonb_typeof(style) = 'array'
      THEN ARRAY(SELECT jsonb_array_elements_text(style)::real) END,
    condition, "conditionSd", looks, advertiser, "advertUpdatedOn", "baitRisk", "firstSeenAt",
    "lastSeenAt", "checkedAt", "checkResult"
  FROM jsonb_to_recordset($1::jsonb) AS x("houseRow" bigint, "roomId" text, label text,
    "roomType" text, layout text, "sizeSqm" real, floor int, "ownBath" boolean,
    "ownToilet" boolean, "ownKitchen" boolean, furnished boolean, "rentYen" int, fees jsonb,
    "rentTerms" jsonb, "monthlyKnownYen" int, "sunkKnownYen" int, "cashKnownYen" int,
    "unknownFees" int, "minMonths" int, "maxMonths" int, "termMonths" int, "availableFrom" date,
    status text, bedrooms jsonb, facts jsonb, style jsonb, condition real, "conditionSd" real,
    looks jsonb, advertiser text, "advertUpdatedOn" date, "baitRisk" real,
    "firstSeenAt" timestamptz, "lastSeenAt" timestamptz, "checkedAt" timestamptz,
    "checkResult" text)
  RETURNING room_id AS id, source_key AS key`;

interface Inserted {
  id: string;
  key: string;
}

const byKey = (rows: readonly Inserted[]): Map<string, string> =>
  new Map(rows.map((row) => [row.key, row.id]));

function roomRow(room: RoomRecord, houses: ReadonlyMap<string, string>) {
  const fees = feeSummary(room.fees);
  return {
    ...room,
    houseRow: houses.get(room.houseId),
    monthlyKnownYen: room.rentYen === null ? null : room.rentYen + fees.monthlyKnownYen,
    sunkKnownYen: fees.sunkKnownYen,
    cashKnownYen: fees.cashKnownYen,
    unknownFees: fees.unknown.length,
  };
}

// The database numbers rows itself, so links between them are written afterwards.
async function linkRows(
  db: PoolClient,
  table: "houses" | "rooms",
  pairs: readonly { id: string | undefined; other: string | undefined }[],
): Promise<void> {
  const [column, key] = table === "houses" ? ["duplicate_of", "house_id"] : ["twin_of", "room_id"];
  await db.query(
    `UPDATE public.${table} t SET ${column} = x.other
     FROM jsonb_to_recordset($1::jsonb) AS x(id bigint, other bigint) WHERE t.${key} = x.id`,
    [JSON.stringify(pairs)],
  );
}

async function insertHomes(db: PoolClient, homes: SampleHomes): Promise<void> {
  const houses: readonly HouseRecord[] = homes.houses;
  const houseIds = byKey(await inBatches(houses, (json) => db.query<Inserted>(HOUSE_SQL, [json])));
  const rooms = homes.rooms.map((room) => roomRow(room, houseIds));
  const roomIds = byKey(await inBatches(rooms, (json) => db.query<Inserted>(ROOM_SQL, [json])));
  await linkRows(
    db,
    "houses",
    houses
      .filter((h) => h.duplicateOf)
      .map((h) => ({ id: houseIds.get(h.houseId), other: houseIds.get(h.duplicateOf!) })),
  );
  await linkRows(
    db,
    "rooms",
    homes.rooms
      .filter((r) => r.twinOf)
      .map((r) => ({ id: roomIds.get(r.roomId), other: roomIds.get(r.twinOf!) })),
  );
}

async function main(): Promise<void> {
  const priorsOnly = process.argv.includes("--fee-priors");
  if (!priorsOnly) assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
  await withPool(async (pool) => {
    if (priorsOnly) {
      await upsertFeePriors(pool, FEE_PRIORS);
      console.log(`Wrote ${String(FEE_PRIORS.length)} fee priors.`);
      return;
    }
    const geography = await loadSampleGeography(pool);
    const homes = makeSampleHomes({
      seed: SEED,
      houses: HOUSES,
      today: new Date().toISOString().slice(0, 10),
      ...geography,
    });
    await withTransaction(pool, async (db) => {
      await replaceSources(db, homes.sources);
      await insertHomes(db, homes);
      await upsertFeePriors(db, FEE_PRIORS);
    });
    console.log(
      `Seeded ${String(homes.houses.length)} sample homes with ${String(homes.rooms.length)} rooms.`,
    );
  });
}

runIfMain(import.meta.url, main, "message-only");
