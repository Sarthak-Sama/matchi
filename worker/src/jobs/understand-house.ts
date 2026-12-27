import { placeHouses, tieTwins, type OpenOptions } from "@tokyo/shared/server";
import type { Pool } from "pg";
import { z } from "zod";

import { defineJob } from "../queue.js";
import { rateCondition } from "../understand/condition.js";
import { readHomePhotos, type PhotosRead } from "../understand/house-style.js";

/** Where the house is, then what its photos show. Reads only what is still missing. */
export async function understandHouse(
  db: Pool,
  houseId: string,
  options: OpenOptions = {},
): Promise<PhotosRead> {
  await placeHouses(db, [houseId]);
  const { rows } = await db.query<{ id: string }>(
    "SELECT room_id::text AS id FROM public.rooms WHERE house_id = $1 AND status <> 'closed'",
    [houseId],
  );
  const photos = await readHomePhotos(
    db,
    rows.map((row) => row.id),
    options,
  );
  await rateCondition(
    db,
    rows.map((row) => row.id),
  );
  // The place and the photos' fingerprints can both show that two adverts are one home.
  await tieTwins(db, [houseId]);
  return photos;
}

export default defineJob({
  name: "understand_house",
  payload: z.object({ v: z.literal(1), houseId: z.string() }),
  key: ({ houseId }) => `understand:${houseId}`,
  // The photo model takes much memory, so one house at a time.
  queue: () => "photos",
  // Homes someone is waiting for go first.
  priority: 5,
  retries: 3,
  run: async ({ houseId }, { db, log }) => {
    const { opened, failed } = await understandHouse(db, houseId);
    if (opened > 0) log(`House ${houseId}: ${opened} photos opened, ${failed} not read`);
  },
});
