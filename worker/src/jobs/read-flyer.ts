// Reads the flyer of a home somebody kept, for the fees its advert leaves out. Only homes in a
// shortlist, only from sites Matchi may open, each flyer once. The picture is dropped after reading.
import { FEE_KEYS, FeesSchema, feeSummary, type Fees } from "@tokyo/shared";
import {
  inTransaction,
  openPhoto,
  type JobSpec,
  type OpenOptions,
  type VisionOptions,
} from "@tokyo/shared/server";
import type { Pool } from "pg";
import { z } from "zod";

import { recordModelUse } from "../ledger.js";
import { defineJob } from "../queue.js";
import { readFlyer, withFlyer, type FlyerReading } from "../understand/flyer.js";

const FlyerPayload = z.object({ v: z.literal(1), roomId: z.string() });

export const readFlyerJob: JobSpec<z.infer<typeof FlyerPayload>> = {
  name: "read_flyer",
  payload: FlyerPayload,
  key: ({ roomId }) => `flyer:${roomId}`,
  queue: () => "flyers",
  priority: 5,
  retries: 1,
};

// How a site labels the picture. 図面 alone is a floor plan.
const FLYER_LABEL = "募集図面|販売図面|物件図面|チラシ|マイソク|flyer|flier";

// The last answer about a home is the one that counts, as on the saved homes page. A site that
// reserves its rights was only cleared for its pages and photos.
const KEPT_FLYERS_SQL = `
  WITH answers AS (
    SELECT DISTINCT ON (s.id, x.house) x.house, x.type
    FROM public.agent_sessions s
    CROSS JOIN LATERAL (
      SELECT coalesce(e#>>'{chosen,house}', e#>>'{home,house}') AS house, e->>'type' AS type, n
      FROM jsonb_array_elements(coalesce(s.state->'evidence', '[]')) WITH ORDINALITY AS j (e, n)
      WHERE e->>'type' IN ('choose_home', 'reject_home')) x
    ORDER BY s.id, x.house, x.n DESC),
  kept AS (
    SELECT house FROM answers WHERE type = 'choose_home'
    UNION SELECT house_id::text FROM public.watches WHERE kind = 'house' AND house_id IS NOT NULL)
  SELECT DISTINCT ON (r.room_id) r.room_id::text AS "roomId", h.source_id AS "sourceId", p.url, f.read_at AS "readAt",
    f.rent_yen AS "rentYen", f.fees AS "flyerFees"
  FROM kept k JOIN public.houses h ON h.house_id::text = k.house
  JOIN public.listing_sources s USING (source_id)
  JOIN public.rooms r USING (house_id)
  JOIN public.house_photos p ON p.house_id = h.house_id AND p.room_id = r.room_id
  LEFT JOIN public.flyer_readings f ON f.room_id = r.room_id AND f.url = p.url
  WHERE array_to_string(p.tags, ' ') ~* $1 AND r.status <> 'closed' AND s.enabled
    AND s.permission NOT IN ('none', 'rights_reserved')
    AND (h.expires_at IS NULL OR h.expires_at > now())
    AND ($2::bigint IS NULL OR r.room_id = $2::bigint)
    AND ($3::text[] IS NULL OR h.source_id = ANY($3::text[]))
  ORDER BY r.room_id, p.photo_id`;

interface KeptFlyer {
  roomId: string;
  sourceId: string;
  url: string;
  readAt: Date | null;
  rentYen: number | null;
  flyerFees: FlyerReading["fees"] | null;
}

async function keptFlyers(
  db: Pool,
  roomId: string | null,
  sourceIds: readonly string[] | null,
): Promise<KeptFlyer[]> {
  const { rows } = await db.query<KeptFlyer>(KEPT_FLYERS_SQL, [FLYER_LABEL, roomId, sourceIds]);
  return rows;
}

// The listing may have been read again since, so the fees are taken as they are now.
async function useReading(
  db: Pool,
  roomId: string,
  reading: FlyerReading,
  readAt: Date,
): Promise<void> {
  await inTransaction(db, async (client) => {
    const { rows } = await client.query(
      "SELECT rent_yen, fees FROM public.rooms WHERE room_id = $1 FOR UPDATE",
      [roomId],
    );
    const room = rows[0] as { rent_yen: number | null; fees: Fees } | undefined;
    if (!room) return;
    const fees = withFlyer(FeesSchema.parse(room.fees), room.rent_yen, reading, readAt);
    const sums = feeSummary(fees);
    await client.query(
      `UPDATE public.rooms SET fees = $2::jsonb, monthly_known_yen = $3, sunk_known_yen = $4,
         cash_known_yen = $5, unknown_fees = $6, updated_at = now()
       WHERE room_id = $1 AND fees IS DISTINCT FROM $2::jsonb`,
      [
        roomId,
        JSON.stringify(fees),
        sums.monthlyKnownYen,
        sums.sunkKnownYen,
        sums.cashKnownYen,
        FEE_KEYS.filter((key) => fees[key].state === "unknown").length,
      ],
    );
  });
}

async function readNew(
  db: Pool,
  flyer: KeptFlyer,
  options: OpenOptions & { model?: VisionOptions },
  log: (message: string) => void,
): Promise<{ reading: FlyerReading; readAt: Date } | null> {
  const bytes = await openPhoto(db, flyer.sourceId, flyer.url, options);
  if (!bytes) return null;
  let wasPaid = false;
  const answer = await readFlyer(bytes, {
    db,
    // Paid for a home, not for a conversation: several people may keep the same one.
    onUse: async (use) => {
      wasPaid = true;
      await recordModelUse(db, { kind: "read_flyer", sessionId: null, ...use }, log);
    },
    ...options.model,
  });
  // A useless answer is kept as "says nothing", or it would be paid for again each hour.
  const reading = answer ?? (wasPaid ? { rentYen: null, fees: [] } : null);
  if (!reading) return null;
  const readAt = new Date();
  await db.query(
    `INSERT INTO public.flyer_readings (room_id, url, rent_yen, fees, read_at)
     SELECT room_id, $2, $3, $4::jsonb, $5 FROM public.rooms WHERE room_id = $1
     ON CONFLICT (room_id, url) DO NOTHING`,
    [flyer.roomId, flyer.url, reading.rentYen, JSON.stringify(reading.fees), readAt],
  );
  return { reading, readAt };
}

/** Reads the flyer once, and puts what it says beside the listing's fees each time. */
export async function readHomeFlyer(
  db: Pool,
  roomId: string,
  log: (message: string) => void,
  options: OpenOptions & { model?: VisionOptions } = {},
): Promise<void> {
  const flyer = (await keptFlyers(db, roomId, null))[0];
  if (!flyer) return;
  const known = flyer.readAt && {
    reading: { rentYen: flyer.rentYen, fees: flyer.flyerFees ?? [] },
    readAt: flyer.readAt,
  };
  const read = known ?? (await readNew(db, flyer, options, log));
  if (!read) return log(`room ${roomId}: flyer not read`);
  await useReading(db, roomId, read.reading, read.readAt);
}

export default defineJob({
  ...readFlyerJob,
  schedule: {
    // Each hour, also for flyers already read: a new look at the listing writes its own fees again.
    cron: "23 * * * *",
    payloads: async ({ db, sourceIds }) => {
      const flyers = await keptFlyers(db, null, sourceIds);
      return [...new Set(flyers.map(({ roomId }) => roomId))].map((roomId) => ({ v: 1, roomId }));
    },
  },
  run: ({ roomId }, { db, log }) => readHomeFlyer(db, roomId, log),
});
