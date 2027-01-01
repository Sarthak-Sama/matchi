import { checkRoomJob, enqueue, isWorkerRunning } from "@tokyo/shared/server";

import { homeDb, rowsOf, type DbPool } from "../db.js";

export const GONE_REPORTS_A_DAY = 10;

export type Reported = "there" | "gone" | "price";

const RESULTS: Record<Reported, string> = { there: "open", gone: "closed", price: "price" };

// A home the person handed over is theirs alone, so what they say about it stays with it.
async function noteOwn(
  db: DbPool,
  sessionId: string,
  houseId: string,
  what: Reported,
): Promise<void> {
  if (what === "price") return;
  await rowsOf(
    db,
    `UPDATE public.member_homes SET updated_at = now(),
       seen_at = CASE WHEN $3 THEN seen_at ELSE now() END,
       home = jsonb_set(home, '{room,reportedGoneAt}',
         CASE WHEN $3 THEN to_jsonb(now()) ELSE 'null'::jsonb END)
     WHERE session_id = $1::uuid AND member_home_id = $2::uuid`,
    [sessionId, houseId.replace(/^m:/, ""), what === "gone"],
  );
}

// "Gone" takes the home out of everyone's picks until its own page says otherwise. The caller has
// made sure that this conversation can see it.
export async function reportHome(
  db: DbPool,
  sessionId: string,
  { houseId, roomId, what }: { houseId: string; roomId: string; what: Reported },
): Promise<void> {
  if (houseId.startsWith("m:")) return noteOwn(db, sessionId, houseId, what);
  await rowsOf(
    db,
    `INSERT INTO public.availability_checks (room_id, method, session_id, result)
     VALUES ($1, 'member', $2::uuid, $3)
     ON CONFLICT (room_id, session_id) DO UPDATE SET result = excluded.result, at = now()`,
    [roomId, sessionId, RESULTS[what]],
  );
  if (what === "there") return;
  if (what === "gone") {
    // Past a few a day, one conversation's word only asks for a check.
    await rowsOf(
      db,
      `UPDATE public.rooms SET reported_gone_at = now(), updated_at = now()
       WHERE room_id = $1 AND (SELECT count(*) FROM public.availability_checks
         WHERE session_id = $2::uuid AND result = 'closed' AND at > now() - interval '1 day') <= $3`,
      [roomId, sessionId, GONE_REPORTS_A_DAY],
    );
  }
  if (await isWorkerRunning(homeDb(db))) await enqueue(homeDb(db), checkRoomJob, { v: 1, roomId });
}
