// Work handed to the worker. The queue lives in Postgres, so adding to it is one SQL call.
import { z } from "zod";

import type { Db } from "./open-page.js";

export interface Versioned {
  v: 1;
}

export interface JobSpec<P extends Versioned = Versioned> {
  name: string;
  /** Checked when the job is added and again when it runs. Plain JSON values, no transforms. */
  payload: z.ZodType<P>;
  /**
   * Adding a job whose key is already waiting replaces the waiting one. If that
   * one is running, the new job is separate and may start beside it (see `queue`),
   * and the running one is not tried again if it fails.
   */
  key(payload: P): string;
  /**
   * Tries after the first one. The wait between them grows from seconds to minutes.
   * A try cut short by a dead worker counts, so a job that kills it can't do so for ever.
   */
  retries: number;
  /** Jobs that return the same name here run one at a time, such as one site's pages. */
  queue?(payload: P): string;
  /** Jobs that are ready run lowest first. 0 when left out. */
  priority?: number;
}

/**
 * Pass the connection that holds your open transaction, and the job is saved or
 * undone with it. Pass a pool, and the job is saved at once.
 * The worker creates the queue's tables when it first starts. Before that, this throws.
 */
export async function enqueue<P extends Versioned>(
  db: Db,
  job: JobSpec<P>,
  payload: P,
): Promise<void> {
  const checked = job.payload.parse(payload);
  await db.query(
    `SELECT graphile_worker.add_job($1, payload := $2::json, queue_name := $3,
       max_attempts := $4, job_key := $5, priority := $6)`,
    [
      job.name,
      JSON.stringify(checked),
      job.queue?.(checked) ?? null,
      job.retries + 1,
      job.key(checked),
      job.priority ?? 0,
    ],
  );
}

const RoomPayload = z.object({ v: z.literal(1), roomId: z.string() });

export const checkRoomJob: JobSpec<z.infer<typeof RoomPayload>> = {
  name: "check_room",
  payload: RoomPayload,
  key: ({ roomId }) => `check:${roomId}`,
  retries: 2,
};

// Reads a home's own page and its photos.
export const lookCloserJob: JobSpec<z.infer<typeof RoomPayload>> = {
  name: "look_closer",
  payload: RoomPayload,
  key: ({ roomId }) => `closer:${roomId}`,
  retries: 2,
};

// One flat as its advert gives it, and nothing about who found it.
const NarrowSearchSchema = z.object({
  v: z.literal(1),
  ward: z.string().regex(/^\d{5}$/),
  sizeSqm: z.number().positive(),
  rentYen: z.number().int().positive(),
  monthlyYen: z.number().int().positive(),
  builtYear: z.number().int().nullable(),
  // The site it is already known from.
  except: z.string().nullable(),
});
export type NarrowSearch = z.infer<typeof NarrowSearchSchema>;

// Looks up a flat's other adverts on the sites Matchi may open.
export const proveHomeJob: JobSpec<NarrowSearch> = {
  name: "prove_home",
  payload: NarrowSearchSchema,
  key: ({ ward, sizeSqm, rentYen, except }) =>
    `prove:${[ward, sizeSqm, rentYen, except ?? ""].join(":")}`,
  // One flat at a time, after the pages people are waiting for.
  queue: () => "prove_home",
  priority: 1,
  retries: 1,
};

// The search itself is in public.live_looks, without anything that names a person or a chat.
const LiveLookPayload = z.object({ v: z.literal(1), lookId: z.string() });

export const liveLookJob: JobSpec<z.infer<typeof LiveLookPayload>> = {
  name: "live_look",
  payload: LiveLookPayload,
  key: ({ lookId }) => `look:${lookId}`,
  queue: ({ lookId }) => `look:${lookId}`,
  retries: 2,
};

// Which mail, and whose. Its words stay with the mail service until the worker reads them.
const AlertMailPayload = z.object({ v: z.literal(1), mailId: z.string(), accountId: z.uuid() });

export const readAlertMailJob: JobSpec<z.infer<typeof AlertMailPayload>> = {
  name: "read_alert_mail",
  payload: AlertMailPayload,
  key: ({ mailId, accountId }) => `mail:${mailId}:${accountId}`,
  queue: () => "read_alert_mail",
  retries: 5,
};

const InquiryPayload = z.object({ v: z.literal(1), inquiryId: z.uuid() });

export const sendInquiryJob: JobSpec<z.infer<typeof InquiryPayload>> = {
  name: "send_inquiry",
  payload: InquiryPayload,
  key: ({ inquiryId }) => `inquiry:${inquiryId}`,
  retries: 3,
};

const ReplyPayload = InquiryPayload.extend({ mailId: z.string() });

export const readReplyJob: JobSpec<z.infer<typeof ReplyPayload>> = {
  name: "read_reply",
  payload: ReplyPayload,
  key: ({ mailId, inquiryId }) => `reply:${mailId}:${inquiryId}`,
  retries: 5,
};

// Which picture, and the conversation that asked. The picture stays in its own private row.
const EmbedUploadPayload = z.object({ v: z.literal(1), uploadId: z.uuid(), sessionId: z.uuid() });

export const embedUploadJob: JobSpec<z.infer<typeof EmbedUploadPayload>> = {
  name: "embed_upload",
  payload: EmbedUploadPayload,
  key: ({ uploadId }) => `upload:${uploadId}`,
  // The photo model takes much memory, so it shares the line of understand_house, ahead of it.
  queue: () => "photos",
  priority: -1,
  retries: 3,
};

/** The running worker holds this Postgres lock, and loses it when it dies. */
export const WORKER_LOCK = "matchi-worker";

export async function isWorkerRunning(db: Db): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT EXISTS (
       SELECT 1 FROM pg_catalog.pg_locks l JOIN pg_catalog.pg_database d ON d.oid = l.database
       WHERE l.locktype = 'advisory' AND l.granted AND l.objsubid = 1
         AND d.datname = current_database()
         AND ((l.classid::bigint << 32) | l.objid::bigint) = hashtext($1)::bigint) AS running`,
    [WORKER_LOCK],
  );
  return (rows[0] as { running: boolean }).running;
}

const RoomOpenedPayload = RoomPayload.extend({ openedAt: z.iso.datetime() });

export const roomOpenedJob: JobSpec<z.infer<typeof RoomOpenedPayload>> = {
  name: "room_opened",
  payload: RoomOpenedPayload,
  key: ({ roomId, openedAt }) => `opened:${roomId}:${openedAt}`,
  // One at a time: each may rank a conversation, and a person's daily limit is counted as it goes.
  queue: () => "alerts",
  retries: 8,
};
