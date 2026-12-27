import type { HomeKind } from "../contracts/homes.js";
import {
  addressBlock,
  buildingsDiffer,
  mayBeSameHome,
  nameKey,
  placeNames,
  roomNumberKey,
  sameBuilding,
  sameHome,
  type HomeIdentity,
} from "../homes/same-home.js";
import type { Db } from "./open-page.js";
import { stationBook, wardOf } from "./stations.js";
import { inTransaction } from "./transaction.js";

interface HouseRow {
  house_id: string;
  source_id: string;
  name_ja: string;
  address: string | null;
  home_type: HomeKind;
  year_built: number | null;
  stations: string[];
  lat: number | null;
  lon: number | null;
  duplicate_of: string | null;
}

interface RoomRow {
  room_id: string;
  house_id: string;
  label: string | null;
  layout: string | null;
  size_sqm: number | null;
  floor: number | null;
  rent_yen: number | null;
  hashes: string[];
  twin_of: string | null;
}

export interface Tied {
  id: string;
  houseId: string;
  kind: HomeKind;
  home: HomeIdentity;
}

const HOUSES_SQL = `
  WITH touched AS (
    SELECT house_id, access FROM public.houses WHERE house_id = ANY($1::bigint[])
  ), near AS (
    SELECT h.house_id, coalesce(h.duplicate_of, h.house_id) AS root FROM public.houses h
    WHERE EXISTS (
      SELECT 1 FROM touched t, jsonb_array_elements(t.access) mine,
        jsonb_array_elements(h.access) theirs
      WHERE mine->>'stationGroupId' = theirs->>'stationGroupId')
    UNION SELECT h.house_id, coalesce(h.duplicate_of, h.house_id) FROM public.houses h
    WHERE h.house_id = ANY($1::bigint[])
  ), twins AS (
    SELECT coalesce(r.twin_of, r.room_id) AS root FROM public.rooms r JOIN near USING (house_id)
  )
  SELECT h.house_id, h.source_id, h.name_ja, h.address, h.home_type, h.year_built,
    ARRAY(SELECT a->>'stationGroupId' FROM jsonb_array_elements(h.access) a) AS stations,
    CASE WHEN h.point_precision = 'block' THEN ST_Y(h.point) END AS lat,
    CASE WHEN h.point_precision = 'block' THEN ST_X(h.point) END AS lon,
    h.duplicate_of
  FROM public.houses h JOIN public.listing_sources s USING (source_id)
  WHERE s.enabled AND (s.kind = 'sample') = (
      SELECT bool_or(mine.kind = 'sample') FROM public.houses t
      JOIN public.listing_sources mine USING (source_id) WHERE t.house_id = ANY($1::bigint[]))
    AND (h.expires_at IS NULL OR h.expires_at > now()) AND (
    h.house_id IN (SELECT house_id FROM near)
    OR coalesce(h.duplicate_of, h.house_id) IN (SELECT root FROM near)
    OR EXISTS (SELECT 1 FROM public.rooms r WHERE r.house_id = h.house_id
               AND (r.room_id IN (SELECT root FROM twins) OR r.twin_of IN (SELECT root FROM twins))))
  ORDER BY s.kind = 'owner' DESC, h.house_id`;

const ROOMS_SQL = `
  SELECT r.room_id, r.house_id, r.label, r.layout, r.size_sqm, r.floor, r.rent_yen, r.twin_of,
    ARRAY(SELECT coalesce(p.sha256, p.phash::text) FROM public.house_photos p
          WHERE p.room_id = r.room_id AND coalesce(p.sha256, p.phash::text) IS NOT NULL) AS hashes
  FROM public.rooms r WHERE r.house_id = ANY($1::bigint[]) ORDER BY r.room_id`;

// Whatever could match must share one of these, so each room meets only a few others.
function buckets({ home }: Tied): string[] {
  const number = roomNumberKey(home.roomNumber);
  const name = nameKey(home.buildingName);
  return [number && `no:${number}`, name && `name:${name}`].filter((key) => key !== null);
}

function candidateGroups(byBucket: Map<string, Set<Tied[]>>, item: Tied): Set<Tied[]> {
  return new Set(buckets(item).flatMap((key) => [...(byBucket.get(key) ?? [])]));
}

// The first of each group is the one the others point to. Everyone in a group must fit everyone
// else, so an unnamed advert can never join two buildings with different names.
export function groupTies(
  items: readonly Tied[],
  linked: (a: Tied, b: Tied) => boolean,
  fits: (a: Tied, b: Tied) => boolean,
): Map<string, string | null> {
  const byBucket = new Map<string, Set<Tied[]>>();
  const groups: Tied[][] = [];
  for (const item of items) {
    const home = [...candidateGroups(byBucket, item)].find(
      (group) =>
        group.every((other) => fits(other, item)) && group.some((other) => linked(other, item)),
    );
    const group = home ?? [];
    if (!home) groups.push(group);
    group.push(item);
    for (const key of buckets(item)) byBucket.set(key, (byBucket.get(key) ?? new Set()).add(group));
  }
  return new Map(
    groups.flatMap((group) =>
      group.map((item, i): [string, string | null] => [item.id, i === 0 ? null : group[0]!.id]),
    ),
  );
}

const sameRoom = (a: Tied, b: Tied): boolean =>
  a.houseId !== b.houseId && a.kind === b.kind && sameHome(a.home, b.home);

const mayBeSameRoom = (a: Tied, b: Tied): boolean =>
  sameRoom(a, b) || (a.houseId !== b.houseId && a.kind === b.kind && mayBeSameHome(a.home, b.home));

const SIZE_STEPS = 10;
const sizeStep = ({ home }: Tied): number | null =>
  home.sizeSqm === null ? null : Math.round(home.sizeSqm * SIZE_STEPS);

type Group = readonly Tied[];

const shareSite = (a: Group, b: Group): boolean =>
  a.some((x) => b.some((y) => x.home.siteId === y.home.siteId));

// Ties groups that agree on everything but have no room number to prove it, where each is the only
// one that fits the other. Two flats alike on one site leave all of them apart.
export function tieOnlyMatches(
  items: readonly Tied[],
  sure: ReadonlyMap<string, string | null>,
): Map<string, string | null> {
  const groups = new Map<string, Tied[]>();
  for (const item of items) {
    const root = sure.get(item.id) ?? item.id;
    groups.set(root, [...(groups.get(root) ?? []), item]);
  }
  const bySize = new Map<number, Set<string>>();
  for (const [root, group] of groups) {
    const step = sizeStep(group[0]!);
    if (step !== null) bySize.set(step, (bySize.get(step) ?? new Set()).add(root));
  }
  const fit = (a: Group, b: Group): boolean => a.every((x) => b.every((y) => mayBeSameRoom(x, y)));
  const matches = new Map(
    [...groups].map(([root, group]): [string, string[]] => {
      const step = sizeStep(group[0]!);
      if (step === null) return [root, []];
      const near = [step - 1, step, step + 1].flatMap((size) => [...(bySize.get(size) ?? [])]);
      return [root, near.filter((other) => other !== root && fit(group, groups.get(other)!))];
    }),
  );
  const isOnly = (root: string, match: string): boolean =>
    matches
      .get(root)!
      .every((other) => other === match || !shareSite(groups.get(other)!, groups.get(match)!));

  const pointers = new Map(sure);
  const joined = new Set<string>();
  for (const [root, group] of groups) {
    if (joined.has(root)) continue;
    const all = [...group];
    for (const match of matches.get(root)!) {
      if (joined.has(match) || !isOnly(root, match) || !isOnly(match, root)) continue;
      const other = groups.get(match)!;
      if (!fit(all, other)) continue;
      all.push(...other);
      joined.add(match);
      for (const { id } of other) pointers.set(id, root);
    }
    if (all.length > group.length) joined.add(root);
  }
  return pointers;
}

async function savePointers(
  db: Db,
  table: "houses" | "rooms",
  before: ReadonlyMap<string, string | null>,
  after: ReadonlyMap<string, string | null>,
): Promise<string[]> {
  const changed = [...after].filter(([id, to]) => (before.get(id) ?? null) !== to);
  if (changed.length === 0) return [];
  const [id, pointer] = table === "houses" ? ["house_id", "duplicate_of"] : ["room_id", "twin_of"];
  await db.query(
    `UPDATE public.${table} t SET ${pointer} = c.root, updated_at = now()
     FROM unnest($1::bigint[], $2::bigint[]) AS c (id, root) WHERE t.${id} = c.id`,
    [changed.map(([key]) => key), changed.map(([, to]) => to)],
  );
  return changed.map(([key]) => key);
}

// Ties adverts for one room together, and one building's rows on several sites. Returns how many
// rows changed.
export async function tieTwins(db: Db, houseIds: readonly string[]): Promise<number> {
  if (houseIds.length === 0) return 0;
  const book = await stationBook(db);
  return inTransaction(db, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('matchi:tie-twins'))");
    const houses = (await client.query(HOUSES_SQL, [houseIds])).rows as HouseRow[];
    const ids = houses.map((house) => house.house_id);
    const rooms = (await client.query(ROOMS_SQL, [ids])).rows as RoomRow[];
    const labels = new Map<string, string | null>();
    // Only a house of one room, such as a flat's advert, can be named after its room.
    for (const { house_id, label } of rooms) {
      labels.set(house_id, labels.has(house_id) ? null : label);
    }
    const tiedHouses = new Map(
      houses.map((house): [string, Tied] => {
        const ward = wardOf(book, house.address);
        const home: HomeIdentity = {
          siteId: house.source_id,
          buildingName: placeNames(
            house.source_id,
            house.name_ja || null,
            labels.get(house.house_id) ?? null,
          ).buildingName,
          stations: house.stations,
          wardCode: ward === "elsewhere" ? null : ward,
          addressBlock: addressBlock(house.address),
          lat: house.lat,
          lon: house.lon,
          roomNumber: null,
          layout: null,
          sizeSqm: null,
          floor: null,
          builtYear: house.year_built,
          rentYen: null,
          photoHashes: [],
        };
        const { house_id: id, home_type: kind } = house;
        return [id, { id, houseId: id, kind, home }];
      }),
    );
    const names = new Map(houses.map((house) => [house.house_id, house.name_ja || null]));
    const order = new Map(ids.map((id, i) => [id, i]));
    const tiedRooms = rooms
      .map((room): Tied => {
        const house = tiedHouses.get(room.house_id)!;
        const home: HomeIdentity = {
          ...house.home,
          ...placeNames(house.home.siteId, names.get(room.house_id)!, room.label),
          layout: room.layout,
          sizeSqm: room.size_sqm,
          floor: room.floor,
          rentYen: room.rent_yen,
          photoHashes: room.hashes,
        };
        return { ...house, id: room.room_id, home };
      })
      .sort((a, b) => order.get(a.houseId)! - order.get(b.houseId)!);

    const twins = tieOnlyMatches(tiedRooms, groupTies(tiedRooms, sameRoom, sameRoom));
    const houseOf = new Map(rooms.map((room) => [room.room_id, room.house_id]));
    const proven = new Set<string>();
    const pair = (a: string, b: string) => [a, b].sort().join("|");
    for (const [room, root] of twins) {
      if (root) proven.add(pair(houseOf.get(room)!, houseOf.get(root)!));
    }
    // One proven room proves the building, even where a name is hidden.
    const buildings = groupBuildings([...tiedHouses.values()], (a, b) =>
      proven.has(pair(a.id, b.id)),
    );
    const before = new Map(houses.map((house) => [house.house_id, house.duplicate_of]));
    const beforeRooms = new Map(rooms.map((room) => [room.room_id, room.twin_of]));
    const changed = [
      ...(await savePointers(client, "houses", before, buildings)),
      ...(await savePointers(client, "rooms", beforeRooms, twins)),
    ];
    return changed.length;
  });
}

function groupBuildings(
  houses: readonly Tied[],
  proven: (a: Tied, b: Tied) => boolean,
): Map<string, string | null> {
  const linked = (a: Tied, b: Tied) =>
    a.kind === b.kind && (sameBuilding(a.home, b.home) || proven(a, b));
  const fits = (a: Tied, b: Tied) => proven(a, b) || !buildingsDiffer(a.home, b.home);
  const pointers = new Map<string, string | null>();
  const groups: Tied[][] = [];
  for (const house of houses) {
    const group = groups.find(
      (members) =>
        members.some((other) => linked(other, house)) &&
        members.every((other) => fits(other, house)),
    );
    pointers.set(house.id, group ? group[0]!.id : null);
    if (group) group.push(house);
    else groups.push([house]);
  }
  return pointers;
}
