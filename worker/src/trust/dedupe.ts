import { placeNames, roomNumberKey } from "@tokyo/shared";
import { tieTwins } from "@tokyo/shared/server";
import type { Pool } from "pg";

const HOUSES_AT_ONCE = 200;

interface Advert {
  roomId: string;
  twinOf: string | null;
  sourceId: string;
  name: string | null;
  label: string | null;
  rentYen: number | null;
}

const numberOf = ({ sourceId, name, label }: Advert): string | null =>
  roomNumberKey(placeNames(sourceId, name, label).roomNumber);

// Where two sites both print the number of a room, they nearly always ask the same rent for it. So
// a different rent with no number to prove the match is the flat next door.
function isOneRoom(a: Advert, b: Advert): boolean {
  if (a.rentYen === b.rentYen) return true;
  const number = numberOf(a);
  return number !== null && number === numberOf(b);
}

// Which advert each one points to once those that only look alike are apart. The first leads.
export function withoutLookalikes(adverts: readonly Advert[]): Map<string, string | null> {
  const groups: Advert[][] = [];
  const twins = new Map<string, string | null>();
  for (const advert of adverts) {
    const group = groups.find((members) => members.every((other) => isOneRoom(other, advert)));
    twins.set(advert.roomId, group ? group[0]!.roomId : null);
    if (group) group.push(advert);
    else groups.push([advert]);
  }
  return twins;
}

// Every group in which two adverts ask different rents, its leader first.
const DOUBTFUL_SQL = `
  WITH doubtful AS (
    SELECT DISTINCT t.room_id AS root FROM public.rooms r
    JOIN public.rooms t ON t.room_id = r.twin_of
    JOIN public.houses h ON h.house_id = r.house_id
    JOIN public.listing_sources s USING (source_id)
    WHERE s.kind <> 'sample' AND r.rent_yen IS DISTINCT FROM t.rent_yen)
  SELECT d.root::text, r.room_id::text AS "roomId", r.twin_of::text AS "twinOf",
    h.source_id AS "sourceId", nullif(h.name_ja, '') AS name, r.label, r.rent_yen AS "rentYen"
  FROM doubtful d JOIN public.rooms r ON r.room_id = d.root OR r.twin_of = d.root
  JOIN public.houses h USING (house_id)
  ORDER BY d.root, r.twin_of IS NOT NULL, r.room_id`;

export async function untieLookalikes(db: Pool): Promise<number> {
  const { rows } = await db.query<Advert & { root: string }>(DOUBTFUL_SQL);
  const groups = new Map<string, Advert[]>();
  for (const { root, ...advert } of rows) {
    groups.set(root, [...(groups.get(root) ?? []), advert]);
  }
  const changed = [...groups.values()].flatMap((adverts) => {
    const twins = withoutLookalikes(adverts);
    return adverts
      .filter(({ roomId, twinOf }) => twins.get(roomId) !== twinOf)
      .map(({ roomId }) => ({
        roomId,
        to: twins.get(roomId)!,
      }));
  });
  if (changed.length === 0) return 0;
  await db.query(
    `UPDATE public.rooms r SET twin_of = c.root, updated_at = now()
     FROM unnest($1::bigint[], $2::bigint[]) AS c (id, root) WHERE r.room_id = c.id`,
    [changed.map(({ roomId }) => roomId), changed.map(({ to }) => to)],
  );
  return changed.length;
}

// Homes are tied as they are saved, among those known at that moment. This goes over all of them
// again, so that the order in which they came no longer matters.
export async function tieAllHomes(
  db: Pool,
  signal?: AbortSignal,
): Promise<{ homes: number; untied: number }> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT h.house_id::text AS id FROM public.houses h JOIN public.listing_sources s USING (source_id)
     WHERE s.enabled AND s.kind <> 'sample' AND (h.expires_at IS NULL OR h.expires_at > now())
     ORDER BY h.locality_id, h.house_id`,
  );
  const ids = rows.map((row) => row.id);
  let homes = 0;
  while (homes < ids.length && !signal?.aborted) {
    const batch = ids.slice(homes, homes + HOUSES_AT_ONCE);
    await tieTwins(db, batch);
    homes += batch.length;
  }
  return { homes, untied: await untieLookalikes(db) };
}
