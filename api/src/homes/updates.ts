import type { HomeCardPatch, HomesUpdates } from "@tokyo/shared";

import { rowsOf, type DbPool } from "../db.js";
import type { CardRef } from "./cards.js";
import { roomsBeingChecked } from "./look.js";
import type { OpenHomes } from "./service.js";

// A change saved by a slow transaction carries its start time, and the homes ranked here may be a
// few seconds old, so look back a little.
const OVERLAP_SECONDS = 10;
const ROWS_COUNTED = 200;

export interface Asked {
  cursor: string;
  // When the list on the page was made.
  since: string;
  // The homes on the page: its first list in order, then any others.
  shown: readonly CardRef[];
  // How many homes the page says fit.
  total: number;
}

// "<time>" as a view gives it, or "<time>|<checks still running>" from an earlier update.
function readCursor(cursor: string): { at: string; pending: number } {
  const [at = "", pending = "0"] = cursor.split("|");
  return { at, pending: Number(pending) };
}

async function whatChanged(db: DbPool, since: string): Promise<{ at: Date; isChanged: boolean }> {
  const [row] = await rowsOf<{ at: Date; isChanged: boolean }>(
    db,
    `SELECT now() AS at,
       EXISTS (SELECT 1 FROM public.rooms WHERE updated_at > $1::timestamptz - $2 * interval '1 s')
       OR EXISTS (
         SELECT 1 FROM public.houses WHERE updated_at > $1::timestamptz - $2 * interval '1 s')
       AS "isChanged"`,
    [since, OVERLAP_SECONDS],
  );
  return row!;
}

async function countNew(db: DbPool, homes: OpenHomes, since: string): Promise<number> {
  const { rows } = homes.ranking.list({ sort: "best", only: [], from: 0, count: ROWS_COUNTED });
  const stored = rows.map((home) => home.roomId).filter((id) => /^\d+$/.test(id));
  const [row] = await rowsOf<{ count: number }>(
    db,
    `SELECT count(*)::int AS count FROM public.rooms
     WHERE room_id = ANY($1::bigint[]) AND first_seen_at > $2::timestamptz`,
    [stored, since],
  );
  return row!.count;
}

// Null when nothing changed, which costs one small query. `open` ranks the homes, so it comes after.
export async function homeUpdates(
  db: DbPool,
  open: () => Promise<OpenHomes>,
  asked: Asked,
): Promise<HomesUpdates | null> {
  const before = readCursor(asked.cursor);
  const stored = asked.shown.flatMap(({ roomId }) =>
    roomId !== null && /^\d+$/.test(roomId) ? [roomId] : [],
  );
  const [{ at, isChanged }, checking] = await Promise.all([
    whatChanged(db, before.at),
    roomsBeingChecked(db, stored),
  ]);
  if (!isChanged && checking.size === before.pending) return null;

  const homes = await open();
  const order = homes.order();
  const { total } = homes.ranking.recommend();
  const isSameOrder = order.every((id, i) => asked.shown[i]?.houseId === id);
  const orderChanged = !isSameOrder || total !== asked.total;
  const [cards, newHomes] = await Promise.all([
    homes.shown(asked.shown),
    orderChanged ? countNew(db, homes, asked.since) : 0,
  ]);
  const patches: HomeCardPatch[] = cards.map((card) => ({
    ...card,
    checking: checking.has(card.roomId),
  }));
  return {
    cursor: `${at.toISOString()}|${String(checking.size)}`,
    pending: checking.size,
    cards: patches,
    orderChanged,
    newHomes,
    total,
  };
}
