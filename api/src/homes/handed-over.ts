import {
  buildCatalog,
  roomNumberKey,
  sameHome,
  type AreaFeatures,
  type FeePrior,
  type HomeCatalog,
  type HomeIdentity,
  type HomeKind,
  type SourceRecord,
  type StationAccess,
} from "@tokyo/shared";
import type { StationBook } from "@tokyo/shared/server";

import { rowsOf, type DbPool } from "../db.js";
import type { MemberHome } from "./member-homes.js";

const UNNAMED_SITE = "a page you shared";
const SIZE_STEP = 10;

// What one person handed over, ready to rank for them alone.
export interface HandedOver {
  homes: ReadonlyMap<string, MemberHome>;
  sources: ReadonlyMap<string, SourceRecord>;
  catalog: HomeCatalog;
  access: readonly (readonly StationAccess[])[];
}

interface Candidate {
  houseId: string;
  roomId: string;
  kind: HomeKind;
  url: string;
  wardCode: string | null;
  home: HomeIdentity;
}

type SourceRow = Pick<
  SourceRecord,
  "sourceId" | "name" | "url" | "stillFree" | "goneTauDays" | "photoDisplay"
>;

// Never a stored source's id: that source's own homes would then count as handed over too.
export const memberSourceId = (site: string | null): string => `member:${site ?? "page"}`;

async function sourcesOf(
  pool: DbPool,
  homes: readonly MemberHome[],
): Promise<Map<string, SourceRecord>> {
  const sites = [...new Set(homes.map((home) => home.site))];
  const rows = await rowsOf<SourceRow>(
    pool,
    `SELECT source_id AS "sourceId", name, url, still_free AS "stillFree",
       gone_tau_days AS "goneTauDays", photo_display AS "photoDisplay"
     FROM public.listing_sources WHERE source_id = ANY($1::text[])`,
    [sites.filter((site) => site !== null)],
  );
  return new Map(
    sites.map((site) => {
      const known = rows.find((row) => row.sourceId === site);
      const source: SourceRecord = {
        name: site ?? UNNAMED_SITE,
        url: "",
        stillFree: 1,
        goneTauDays: 14,
        photoDisplay: "none",
        ...known,
        sourceId: memberSourceId(site),
        kind: "member",
        checkMaxAgeMinutes: 24 * 60,
      };
      return [source.sourceId, source];
    }),
  );
}

// Rooms that could be one of these: the same page, or the same size to a tenth of a square metre.
const CANDIDATES_SQL = `
  SELECT h.house_id::text AS "houseId", r.room_id::text AS "roomId", h.home_type AS kind, h.url,
    h.source_id AS "siteId", ARRAY(
      SELECT a->>'stationGroupId' FROM jsonb_array_elements(h.access) a) AS stations,
    r.label AS "roomNumber", r.size_sqm AS "sizeSqm", r.floor, h.year_built AS "builtYear",
    r.rent_yen AS "rentYen"
  FROM public.rooms r JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id)
  WHERE s.enabled AND s.kind <> 'sample' AND (h.expires_at IS NULL OR h.expires_at > now())
    AND ((r.size_sqm * ${SIZE_STEP})::int = ANY($1::int[]) OR h.url = ANY($2::text[]))
  ORDER BY s.kind = 'owner' DESC, r.room_id`;

type CandidateRow = Omit<Candidate, "wardCode" | "home"> &
  Pick<
    HomeIdentity,
    "siteId" | "stations" | "roomNumber" | "sizeSqm" | "floor" | "builtYear" | "rentYen"
  >;

function candidateOf(row: CandidateRow, book: StationBook): Candidate {
  const { houseId, roomId, kind, url, ...told } = row;
  const wardCode = book.byId.get(told.stations[0] ?? "")?.wardCode ?? null;
  const home: HomeIdentity = {
    ...told,
    buildingName: null,
    wardCode: null,
    addressBlock: null,
    lat: null,
    lon: null,
    photoHashes: [],
  };
  return { houseId, roomId, kind, url, wardCode, home };
}

const candidateFrom = ({ site, house, room }: MemberHome, book: StationBook): Candidate =>
  candidateOf(
    {
      houseId: house.houseId,
      roomId: room.roomId,
      kind: house.homeType,
      url: house.url,
      siteId: site ?? "page",
      stations: house.access.map((stop) => stop.stationGroupId),
      roomNumber: room.label,
      sizeSqm: room.sizeSqm,
      floor: room.floor,
      builtYear: house.yearBuilt,
      rentYen: room.rentYen,
    },
    book,
  );

const differ = <T>(a: T | null, b: T | null): boolean => a !== null && b !== null && a !== b;

// Two rooms can share a page, so what the page says about each must not disagree either.
const samePage = (a: Candidate, b: Candidate): boolean =>
  a.url !== "" &&
  a.url === b.url &&
  !differ(roomNumberKey(a.home.roomNumber), roomNumberKey(b.home.roomNumber)) &&
  !differ(a.home.sizeSqm, b.home.sizeSqm) &&
  !differ(a.home.floor, b.home.floor);

function sameByFacts(a: Candidate, b: Candidate): boolean {
  if (a.kind !== b.kind) return false;
  // No building name is kept with a handed-over home. One station in common places both.
  const isNear = a.home.stations.some((station) => b.home.stations.includes(station));
  const wardCode = isNear ? (b.wardCode ?? a.wardCode) : null;
  return sameHome({ ...a.home, wardCode }, { ...b.home, wardCode });
}

function twinOf(mine: Candidate, others: readonly Candidate[]): Candidate | undefined {
  const byFacts = others.find((other) => sameByFacts(mine, other));
  if (byFacts) return byFacts;
  // Several rooms on that page fit: which one it is cannot be told.
  const onPage = others.filter((other) => samePage(mine, other));
  return onPage.length === 1 ? onPage[0] : undefined;
}

async function candidatesFor(
  pool: DbPool,
  homes: readonly MemberHome[],
  book: StationBook,
): Promise<Candidate[]> {
  const sizes = homes.flatMap(({ room }) => {
    if (room.sizeSqm === null) return [];
    const step = Math.round(room.sizeSqm * SIZE_STEP);
    return [step - 1, step, step + 1];
  });
  const urls = homes.map(({ house }) => house.url).filter((url) => url !== "");
  const rows = await rowsOf<CandidateRow>(pool, CANDIDATES_SQL, [
    [...new Set(sizes)],
    [...new Set(urls)],
  ]);
  return rows.map((row) => candidateOf(row, book));
}

function twinsOf(
  homes: readonly MemberHome[],
  stored: readonly Candidate[],
  book: StationBook,
): Map<string, Candidate> {
  const twins = new Map<string, Candidate>();
  const earlier: Candidate[] = [];
  for (const home of homes) {
    const mine = candidateFrom(home, book);
    const twin = twinOf(mine, stored) ?? twinOf(mine, earlier);
    if (twin) twins.set(home.id, twin);
    else earlier.push(mine);
  }
  return twins;
}

export async function handedOver(
  deps: { pool: DbPool; sample: boolean },
  found: readonly MemberHome[],
  book: StationBook,
  areas: readonly AreaFeatures[],
  feePriors: readonly FeePrior[],
): Promise<HandedOver> {
  const [sources, stored] = await Promise.all([
    sourcesOf(deps.pool, found),
    // A real home is never one of the invented ones.
    deps.sample ? [] : candidatesFor(deps.pool, found, book),
  ]);
  const twins = twinsOf(found, stored, book);
  const homes = found.map((home): MemberHome => {
    const station = book.byId.get(home.house.access[0]?.stationGroupId ?? "");
    const twin = twins.get(home.id);
    return {
      ...home,
      house: {
        ...home.house,
        sourceId: memberSourceId(home.site),
        localityId: home.house.localityId ?? station?.localityId ?? null,
        duplicateOf: twin?.houseId ?? null,
      },
      room: { ...home.room, twinOf: twin?.roomId ?? null },
    };
  });
  const catalog = buildCatalog({
    houses: homes.map((home) => home.house),
    rooms: homes.map((home) => home.room),
    sources: [...sources.values()],
    feePriors,
    localityIds: areas.map((area) => area.locality_id),
  });
  const byId = new Map(homes.map((home) => [home.house.houseId, home]));
  return {
    homes: byId,
    sources,
    catalog,
    access: catalog.houseIds.map((id) => byId.get(id)!.house.access),
  };
}
