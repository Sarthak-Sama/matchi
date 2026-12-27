import {
  addressBlock,
  buildCatalog,
  buildingsDiffer,
  mayBeSameHome,
  placeNames,
  roomNumberKey,
  sameBuilding,
  sameHome,
  type AreaFeatures,
  type FeePrior,
  type HomeCatalog,
  type HomeIdentity,
  type HomeKind,
  type SourceRecord,
  type StationAccess,
} from "@tokyo/shared";
import { wardOf, type StationBook } from "@tokyo/shared/server";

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
  // The advert its twins point to, so one flat's adverts count as one.
  root: string;
  kind: HomeKind;
  url: string;
  // The ward of its first station, for a home with no address.
  stationWard: string | null;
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

// Rooms that could be one of these: the same page, the same building name, or the same size to a
// tenth of a square metre.
const CANDIDATES_SQL = `
  SELECT h.house_id::text AS "houseId", r.room_id::text AS "roomId",
    coalesce(r.twin_of, r.room_id)::text AS root, h.home_type AS kind, h.url,
    h.source_id AS "siteId", ARRAY(
      SELECT a->>'stationGroupId' FROM jsonb_array_elements(h.access) a) AS stations,
    r.label AS "roomNumber", r.layout, r.size_sqm AS "sizeSqm", r.floor, h.year_built AS "builtYear",
    r.rent_yen AS "rentYen", h.name_ja AS "buildingName", h.address
  FROM public.rooms r JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id)
  WHERE s.enabled AND s.kind <> 'sample' AND (h.expires_at IS NULL OR h.expires_at > now())
    AND ((r.size_sqm * ${SIZE_STEP})::int = ANY($1::int[]) OR h.url = ANY($2::text[])
      OR h.name_ja = ANY($3::text[]))
  ORDER BY s.kind = 'owner' DESC, r.room_id`;

type CandidateRow = Omit<Candidate, "stationWard" | "home"> &
  Omit<HomeIdentity, "wardCode" | "addressBlock" | "lat" | "lon" | "photoHashes"> & {
    address: string | null;
  };

function candidateOf(row: CandidateRow, book: StationBook): Candidate {
  const { houseId, roomId, root, kind, url, address, ...told } = row;
  const stationWard = book.byId.get(told.stations[0] ?? "")?.wardCode ?? null;
  const ward = wardOf(book, address);
  const home: HomeIdentity = {
    ...told,
    ...placeNames(told.siteId, told.buildingName, told.roomNumber),
    wardCode: ward === "elsewhere" ? null : ward,
    addressBlock: addressBlock(address),
    lat: null,
    lon: null,
    photoHashes: [],
  };
  return { houseId, roomId, root, kind, url, stationWard, home };
}

const candidateFrom = ({ site, house, room, told }: MemberHome, book: StationBook): Candidate =>
  candidateOf(
    {
      houseId: house.houseId,
      roomId: room.roomId,
      root: room.roomId,
      kind: house.homeType,
      url: house.url,
      siteId: site ?? "page",
      stations: house.access.map((stop) => stop.stationGroupId),
      roomNumber: room.label,
      layout: room.layout,
      sizeSqm: room.sizeSqm,
      floor: room.floor,
      builtYear: house.yearBuilt,
      rentYen: room.rentYen,
      ...told,
    },
    book,
  );

const differ = <T>(a: T | null, b: T | null): boolean => a !== null && b !== null && a !== b;

// Two rooms can share a page, so what the page says about each must not disagree either.
const samePage = (a: Candidate, b: Candidate): boolean =>
  a.url !== "" &&
  a.url === b.url &&
  !buildingsDiffer(a.home, b.home) &&
  !differ(roomNumberKey(a.home.roomNumber), roomNumberKey(b.home.roomNumber)) &&
  !differ(a.home.sizeSqm, b.home.sizeSqm) &&
  !differ(a.home.floor, b.home.floor);

type Same = (a: HomeIdentity, b: HomeIdentity) => boolean;

function sameByFacts(a: Candidate, b: Candidate, same: Same): boolean {
  if (a.kind !== b.kind) return false;
  // Where an address is missing, one station in common places both.
  const isNear = a.home.stations.some((station) => b.home.stations.includes(station));
  const shared = isNear
    ? (a.home.wardCode ?? b.home.wardCode ?? b.stationWard ?? a.stationWard)
    : null;
  return same(
    { ...a.home, wardCode: a.home.wardCode ?? shared },
    { ...b.home, wardCode: b.home.wardCode ?? shared },
  );
}

function twinOf(
  mine: Candidate,
  others: readonly Candidate[],
  siblings: readonly Candidate[],
): Candidate | undefined {
  const byFacts = others.find((other) => sameByFacts(mine, other, sameHome));
  if (byFacts) return byFacts;
  // Several rooms on that page fit: which one it is cannot be told.
  const onPage = others.filter((other) => samePage(mine, other));
  if (onPage.length === 1) return onPage[0];
  const like = others.filter((other) => sameByFacts(mine, other, mayBeSameHome));
  const only = new Set(like.map((other) => other.root)).size === 1 ? like[0]! : undefined;
  const isAlone =
    only &&
    !siblings.some(
      (other) => other.home.siteId === mine.home.siteId && sameByFacts(other, only, mayBeSameHome),
    );
  return isAlone ? only : undefined;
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
  const names = homes.flatMap(({ told }) => told.buildingName ?? []);
  const urls = homes.map(({ house }) => house.url).filter((url) => url !== "");
  const rows = await rowsOf<CandidateRow>(pool, CANDIDATES_SQL, [
    [...new Set(sizes)],
    [...new Set(urls)],
    [...new Set(names)],
  ]);
  return rows.map((row) => candidateOf(row, book));
}

// Rows of one reading that carry no link of their own all have the page's address, which then
// tells none of them apart.
function withoutSharedLinks(homes: readonly MemberHome[]): MemberHome[] {
  const reading = ({ sourceUrl, seenAt, house }: MemberHome): string =>
    JSON.stringify([sourceUrl, seenAt, house.url]);
  const rows = new Map<string, number>();
  for (const home of homes) rows.set(reading(home), (rows.get(reading(home)) ?? 0) + 1);
  return homes.map((home) =>
    rows.get(reading(home))! > 1 ? { ...home, house: { ...home.house, url: "" } } : home,
  );
}

interface Tie {
  houseId: string;
  // Null for another room of the same share house.
  roomId: string | null;
}

function tiesOf(
  homes: readonly MemberHome[],
  stored: readonly Candidate[],
  book: StationBook,
): Map<string, Tie> {
  const ties = new Map<string, Tie>();
  const known = [...stored];
  const found = withoutSharedLinks(homes).map((home) => candidateFrom(home, book));
  for (const [i, home] of homes.entries()) {
    const mine = found[i]!;
    const siblings = found.filter((other) => other !== mine);
    const twin =
      twinOf(mine, stored, siblings) ?? twinOf(mine, known.slice(stored.length), siblings);
    if (twin) {
      ties.set(home.id, twin);
      continue;
    }
    // Friends can only take two rooms of one house if both are known to be in it.
    const sibling =
      mine.kind === "share_house" &&
      known.find((other) => other.kind === mine.kind && sameBuilding(mine.home, other.home));
    if (sibling) ties.set(home.id, { houseId: sibling.houseId, roomId: null });
    known.push(sibling ? { ...mine, houseId: sibling.houseId } : mine);
  }
  return ties;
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
  const ties = tiesOf(found, stored, book);
  const homes = found.map((home): MemberHome => {
    const station = book.byId.get(home.house.access[0]?.stationGroupId ?? "");
    const tie = ties.get(home.id);
    return {
      ...home,
      house: {
        ...home.house,
        sourceId: memberSourceId(home.site),
        localityId: home.house.localityId ?? station?.localityId ?? null,
        duplicateOf: tie?.houseId ?? null,
      },
      room: { ...home.room, twinOf: tie?.roomId ?? null },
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
