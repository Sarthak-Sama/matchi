// Asks about the person's open wishes for up to twelve of their likeliest homes, and keeps the
// answers for that conversation. Pairs already answered for the same advert words are skipped.
import { FACTS, askableWishes, type FactKey, type FactValues } from "@tokyo/shared";
import {
  advertHash,
  checkWishes,
  checkWishesJob,
  storedWishAnswers,
  type AdvertHome,
  type Db,
  type WishAnswer,
} from "@tokyo/shared/server";
import { z } from "zod";

import { recordModelUse } from "../ledger.js";
import { defineJob } from "../queue.js";

interface Stored {
  homeId: string;
  homeType: string;
  roomType: string;
  layout: string | null;
  sizeSqm: number | null;
  floor: number | null;
  yearBuilt: number | null;
  facilities: string[];
  houseFacts: FactValues;
  roomFacts: FactValues;
}

const STORED_ROOMS = `
  SELECT r.room_id::text AS "homeId", h.home_type AS "homeType", r.room_type AS "roomType",
    r.layout, r.size_sqm AS "sizeSqm", r.floor, h.year_built AS "yearBuilt", h.facilities,
    h.facts AS "houseFacts", r.facts AS "roomFacts"
  FROM public.rooms r JOIN public.houses h USING (house_id)
  WHERE r.room_id::text = ANY($2::text[]) AND (h.expires_at IS NULL OR h.expires_at > now())
  UNION ALL
  SELECT 'm:' || m.member_home_id, m.home->'house'->>'homeType', m.home->'room'->>'roomType',
    m.home->'room'->>'layout', (m.home->'room'->>'sizeSqm')::real, (m.home->'room'->>'floor')::int,
    (m.home->'house'->>'yearBuilt')::int,
    ARRAY(SELECT jsonb_array_elements_text(m.home->'house'->'facilities')),
    m.home->'house'->'facts', m.home->'room'->'facts'
  FROM public.member_homes m
  WHERE m.session_id = $1::uuid AND 'm:' || m.member_home_id = ANY($2::text[])`;

const stated = (label: string, value: unknown): string[] =>
  value === null || value === undefined ? [] : [`${label}: ${String(value)}`];

const factLine = ([key, value]: [string, boolean | number]): string => {
  const answer = typeof value === "number" ? String(value) : value ? "yes" : "no";
  return `${FACTS[key as FactKey].label}: ${answer}`;
};

// Matchi keeps no advert prose: what the advert says is its stated fields and facility words.
function advertOf(home: Stored): AdvertHome {
  const facts = { ...home.houseFacts, ...home.roomFacts };
  return {
    id: home.homeId,
    says: [
      `Kind: ${home.homeType.replace("_", " ")}, ${home.roomType} room`,
      ...stated("Layout", home.layout),
      ...stated("Size in m²", home.sizeSqm),
      ...stated("Floor", home.floor),
      ...stated("Year built", home.yearBuilt),
      ...Object.entries(facts).map(factLine),
      ...home.facilities,
    ],
  };
}

const OpenWishes = z.array(z.string()).catch([]);

async function openWishesOf(db: Db, sessionId: string): Promise<string[]> {
  const { rows } = await db.query(
    `SELECT state #> '{profile,home,openWishes}' AS wishes
     FROM public.agent_sessions WHERE id = $1::uuid`,
    [sessionId],
  );
  return OpenWishes.parse((rows[0] as { wishes: unknown } | undefined)?.wishes);
}

const pairKey = (homeId: string, wish: string): string => JSON.stringify([homeId, wish]);

async function save(
  db: Db,
  sessionId: string,
  answers: readonly WishAnswer[],
  hashes: Map<string, string>,
): Promise<void> {
  const rows = answers.map((a) => ({ ...a, hash: hashes.get(a.homeId) }));
  await db.query(
    `INSERT INTO public.wish_answers (session_id, room_id, wish, advert_hash, answer, quote)
     SELECT $1::uuid, r."homeId", r.wish, r.hash, r.answer, r.quote
     FROM jsonb_to_recordset($2::jsonb)
       AS r("homeId" text, wish text, hash text, answer text, quote text)
     ON CONFLICT (session_id, room_id, wish) DO UPDATE SET
       advert_hash = EXCLUDED.advert_hash, answer = EXCLUDED.answer, quote = EXCLUDED.quote,
       checked_at = now()`,
    [sessionId, JSON.stringify(rows)],
  );
}

export default defineJob({
  ...checkWishesJob,
  run: async ({ sessionId, roomIds }, { db, log }) => {
    const wishes = askableWishes(await openWishesOf(db, sessionId));
    if (wishes.length === 0) return;
    const { rows } = await db.query<Stored>(STORED_ROOMS, [sessionId, roomIds]);
    const homes = rows.map(advertOf);
    const hashes = new Map(homes.map((home) => [home.id, advertHash(home)]));

    const known = await storedWishAnswers(db, sessionId, roomIds);
    const answered = new Set(
      known
        .filter((a) => hashes.get(a.homeId) === a.advertHash)
        .map((a) => pairKey(a.homeId, a.wish)),
    );
    const isOpen = (homeId: string, wish: string): boolean => !answered.has(pairKey(homeId, wish));
    const pendingHomes = homes.filter((home) => wishes.some((wish) => isOpen(home.id, wish)));
    const pendingWishes = wishes.filter((wish) => homes.some((home) => isOpen(home.id, wish)));
    if (pendingHomes.length === 0) return;

    const answers = await checkWishes(pendingHomes, pendingWishes, {
      db,
      onUse: (use) => recordModelUse(db, { kind: "check_wishes", sessionId, ...use }, log),
    });
    // Not tried again: a refused or useless reply would only be paid for twice.
    if (!answers) return log("check_wishes: no answer, nothing stored");
    await save(
      db,
      sessionId,
      answers.filter((a) => isOpen(a.homeId, a.wish)),
      hashes,
    );
  },
});
