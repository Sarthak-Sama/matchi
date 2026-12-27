// The two locks on sending an inquiry and on reading its replies: an environment switch, and a row in
// legal_clearances naming the opinion that allows it. Ask at the moment of acting: either can go.
import { rowsOf, type DbPool } from "../db.js";

export type LockedFeature = "inquiry_send" | "reply_reading";
export type Locks = Record<LockedFeature, boolean>;

export interface LockSettings {
  INQUIRY_SEND_ENABLED: boolean;
  REPLY_READING_ENABLED: boolean;
}

// For the worker, which has no Config.
export const lockSettings = (env: NodeJS.ProcessEnv): LockSettings => ({
  INQUIRY_SEND_ENABLED: env.INQUIRY_SEND_ENABLED === "1",
  REPLY_READING_ENABLED: env.REPLY_READING_ENABLED === "1",
});

/** True for a feature whose two locks are both open. */
export async function openLocks(db: DbPool, settings: LockSettings): Promise<Locks> {
  const rows = await rowsOf<{ feature: string }>(
    db,
    `SELECT feature FROM public.legal_clearances
     WHERE feature IN ('inquiry_send', 'reply_reading')`,
  );
  const isCleared = (feature: LockedFeature): boolean =>
    rows.some((row) => row.feature === feature);
  return {
    inquiry_send: settings.INQUIRY_SEND_ENABLED && isCleared("inquiry_send"),
    reply_reading: settings.REPLY_READING_ENABLED && isCleared("reply_reading"),
  };
}

// A message whose answer nobody could read is not worth sending, so sending needs both.
export const maySend = (locks: Locks): boolean => locks.inquiry_send && locks.reply_reading;
