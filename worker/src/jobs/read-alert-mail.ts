// The mail door (plan 2.8, door 4): a listing site's own email about new homes becomes homes in a
// conversation of the one person whose private address it reached.
//
// Everything in a mail was written by someone else. It is read only when Resend says the site
// itself signed it. Only facts and links to that same site are kept, no link is ever opened, and no
// model is asked about it.
import { readFile, rm } from "node:fs/promises";
import path from "node:path";

import { read, siteFor, type PageTree, type ReadRoom, type Site } from "@tokyo/shared";
import {
  inTransaction,
  LOCAL_MAIL_DIR,
  pageTreeFromHtml,
  readAlertMailJob,
  type Db,
} from "@tokyo/shared/server";
import type { Pool } from "pg";
import { z } from "zod";

import { planAllows, plansOn } from "../notify/email.js";
import { defineJob } from "../queue.js";
import { apiModule } from "../rank.js";

// ---- Fetching a mail ----

const RESEND_URL = "https://api.resend.com/emails/receiving";
const TIMEOUT_MS = 15_000;
const MAX_ANSWER_BYTES = 4 * 1024 * 1024;
export const MAX_WORDS = 1024 * 1024;

// https://resend.com/docs/api-reference/emails/retrieve-received-email
const MailSchema = z.object({
  from: z.string().max(1000),
  subject: z.string().nullish(),
  html: z.string().nullish(),
  text: z.string().nullish(),
  created_at: z.string(),
  // Worked out by Resend's own server, so a sender can't forge it. "pass" also means that the
  // signing domain is the one in From.
  authentication: z.object({ dkim: z.string() }).nullish(),
});
export type ReceivedMail = z.infer<typeof MailSchema>;

export interface MailStore {
  // Null when the mail is gone, too big or not in the promised form. Rejects when it's worth
  // another try.
  fetch(id: string): Promise<ReceivedMail | null>;
  remove(id: string): Promise<void>;
}

const parsedMail = (json: string): ReceivedMail | null => {
  try {
    return MailSchema.safeParse(JSON.parse(json)).data ?? null;
  } catch {
    return null;
  }
};

async function textUpTo(response: Response, limit: number): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    // Leaving the loop also ends the download.
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function resendStore(apiKey: string, send: typeof fetch = fetch): MailStore {
  return {
    async fetch(id) {
      // Pictures stay out of the answer: they would make it too big, and nothing looks at them.
      const response = await send(`${RESEND_URL}/${encodeURIComponent(id)}?html_format=cid`, {
        headers: { authorization: `Bearer ${apiKey}` },
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 404) return null;
        throw new Error(`The mail service answered ${String(response.status)}`);
      }
      const answer = await textUpTo(response, MAX_ANSWER_BYTES);
      return answer === null ? null : parsedMail(answer);
    },
    // Resend documents no way to delete one received mail. How long it keeps them is set there.
    remove: async () => {},
  };
}

// Stands in for Resend on this computer: one file a mail, in the form its API answers with.
export function localStore(dir = path.join(LOCAL_MAIL_DIR, "inbound")): MailStore {
  const fileOf = (id: string): string => path.join(dir, `${z.uuid().parse(id)}.json`);
  return {
    async fetch(id) {
      try {
        const answer = await readFile(fileOf(id), "utf8");
        return Buffer.byteLength(answer) > MAX_ANSWER_BYTES ? null : parsedMail(answer);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    remove: (id) => rm(fileOf(id), { force: true }),
  };
}

export function storeFromEnv(env: NodeJS.ProcessEnv = process.env): MailStore {
  if (env.RESEND_API_KEY) return resendStore(env.RESEND_API_KEY);
  if (env.NODE_ENV === "production") throw new Error("RESEND_API_KEY is required to read mail");
  return localStore();
}

// ---- Reading it ----

const MAX_ROOMS = 50;
const MAX_MESSAGE = 2000;
const MAX_LINKS = 10;

// Somebody whose mail program sends the site's mails on has to confirm that first. Only Gmail's
// message is known here.
const FORWARDERS: Readonly<Record<string, string>> = {
  "forwarding-noreply@google.com": "google.com",
};
const CONFIRMS = /確認|認証|仮登録|本登録|登録(?:手続|完了|のお願い)|confirm|verif|activat/iu;

export interface DoorMessage {
  from: string;
  subject: string;
  text: string;
  links: string[];
}

export interface MailReading {
  site: Site | null;
  rooms: ReadRoom[];
  // A confirmation, for the person to act on.
  message: DoorMessage | null;
}

export function senderOf(from: string): { address: string; domain: string } | null {
  const inside = /<([^<>]*)>\s*$/.exec(from)?.[1] ?? from;
  const domain = /^[^\s<>@",;]+@((?:[a-z0-9-]+\.)+[a-z]{2,})$/i.exec(inside.trim())?.[1];
  return domain === undefined
    ? null
    : { address: inside.trim().toLowerCase(), domain: domain.toLowerCase() };
}

// Nothing invisible: such marks can hide or turn round what a person reads.
export const visible = (text: string): string =>
  text.replace(/\r\n?/g, "\n").replace(/[^\P{C}\n]/gu, "");

export const oneLine = (text: string, most: number): string =>
  visible(text).replace(/\s+/g, " ").trim().slice(0, most);

const LINK = /https?:\/\/[^\s<>"'「」（）]+/g;

// A site's plain-text mail ends each home with its link, or sets homes apart with a ruled line.
function treeOfText(text: string): PageTree {
  const node = (tag: string, items: PageTree["items"], href: string | null = null): PageTree => ({
    tag,
    cls: "",
    href,
    items,
  });
  const blocks: PageTree[][] = [[]];
  for (const line of text.split("\n")) {
    if (/^\s*([^\p{L}\p{N}\s])\1{4,}/u.test(line)) {
      blocks.push([]);
      continue;
    }
    if (line.trim() === "") continue;
    const link = line.match(LINK)?.[0];
    blocks.at(-1)!.push(node("p", link ? [node("a", [line], link)] : [line]));
    if (link) blocks.push([]);
  }
  return node(
    "body",
    blocks.filter((lines) => lines.length > 0).map((lines) => node("div", lines)),
  );
}

export function wordsOf(tree: PageTree): string {
  const lines: string[] = [];
  const visit = (node: PageTree): void => {
    if (node.tag === "head") return;
    for (const item of node.items) {
      if (typeof item === "string") lines.push(item);
      else visit(item);
    }
  };
  visit(tree);
  return lines.join("\n");
}

const linksOf = ({ href, items }: PageTree): string[] => [
  ...(href === null ? [] : [href]),
  ...items.flatMap((item) => (typeof item === "string" ? [] : linksOf(item))),
];

// A link's own marks say who opened which mail, so the common ones go.
function tidyLink(link: string | null, isOurs: (url: URL) => boolean): string | null {
  if (link === null || link.length > 2000 || !URL.canParse(link)) return null;
  const url = new URL(link);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || !isOurs(url)) return null;
  for (const name of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(name)) url.searchParams.delete(name);
  }
  url.hash = "";
  return url.href;
}

// Of a home's free text, only what has the form it should have: the chat's model sees some of it.
const ROOM_NUMBER = /^(?:[A-Z]{1,2}-?)?\d{1,5}[A-Z]?(?:号室?)?$/iu;
const STATION = /^[\p{L}\p{N}・()' -]{1,24}$/u;

function factsOnly(room: ReadRoom, site: Site): ReadRoom {
  const number = room.label === null ? null : oneLine(room.label, 60);
  return {
    ...room,
    label: number !== null && ROOM_NUMBER.test(number) ? number : null,
    url: tidyLink(room.url, (url) => siteFor(url.href)?.id === site.id),
    stops: room.stops?.filter(({ station }) => STATION.test(station)) ?? null,
    advertiser: null,
    // A picture in a mail can report back who looked at it.
    planUrl: null,
    previewUrl: null,
    photos: null,
  };
}

const pageOf = (site: Site): string => `https://${site.hosts[0]!}/`;

/** Null when the mail is to be dropped unread. */
export function readMail(mail: ReceivedMail, now = new Date()): MailReading | null {
  const sender = senderOf(mail.from);
  if (sender === null || mail.authentication?.dkim !== "pass") return null;
  const site = siteFor(`https://${sender.domain}`);
  const forwarder = FORWARDERS[sender.address];
  if (site === null && forwarder === undefined) return null;
  const { html, text } = mail;
  if ((html?.length ?? 0) > MAX_WORDS || (text?.length ?? 0) > MAX_WORDS) return null;

  const trees = [
    ...(html ? [pageTreeFromHtml(html)] : []),
    ...(text ? [treeOfText(visible(text))] : []),
  ];
  const rooms =
    site === null
      ? []
      : (trees.map((tree) => read(tree, pageOf(site), site, now).rooms).find((r) => r.length > 0) ??
        []);

  const subject = oneLine(mail.subject ?? "", 200);
  const words = visible(text?.trim() ? text : trees[0] ? wordsOf(trees[0]) : "").trim();
  const isConfirmation =
    forwarder !== undefined ||
    CONFIRMS.test(subject) ||
    (rooms.length === 0 && CONFIRMS.test(words.slice(0, MAX_MESSAGE)));
  const isTheirs = ({ hostname }: URL): boolean =>
    site === null
      ? hostname === forwarder || hostname.endsWith(`.${forwarder!}`)
      : siteFor(`https://${hostname}`)?.id === site.id;
  const links = trees.flatMap(linksOf).flatMap((link) => tidyLink(link, isTheirs) ?? []);
  return {
    site,
    rooms: rooms.slice(0, MAX_ROOMS).map((room) => factsOnly(room, site!)),
    message: isConfirmation
      ? {
          from: sender.address,
          subject,
          text: words.slice(0, MAX_MESSAGE),
          links: [...new Set(links)].slice(0, MAX_LINKS),
        }
      : null,
  };
}

// ---- Keeping what it says ----

type AddHomes = (db: Db, sessionId: string, input: object) => Promise<{ added: string[] }>;

const isOn = (env: NodeJS.ProcessEnv = process.env): boolean => env.MAIL_DOOR_ENABLED === "1";

const STILL_OPEN = `
  FROM public.mail_door_mails m JOIN public.mail_doors d USING (token)
  WHERE m.mail_id = $1 AND m.account_id = $2::uuid AND m.state = 'waiting'
    AND d.account_id = m.account_id AND (d.until IS NULL OR d.until > now())`;

// The search the person used last.
const CONVERSATION = `
  SELECT id FROM public.agent_sessions WHERE account_id = $1::uuid
  ORDER BY (state->>'mode' = 'homes') DESC, updated_at DESC, id LIMIT 1 FOR KEY SHARE`;

async function finish(
  db: Db,
  { mailId, accountId }: MailOfAccount,
  to: { state: "read" | "dropped"; site?: string | null; homes?: number; message?: object | null },
): Promise<void> {
  await db.query(
    `UPDATE public.mail_door_mails SET state = $3, site = $4, homes = $5, message = $6::jsonb
     WHERE mail_id = $1 AND account_id = $2::uuid AND state = 'waiting'`,
    [
      mailId,
      accountId,
      to.state,
      to.site ?? null,
      to.homes ?? 0,
      to.message ? JSON.stringify(to.message) : null,
    ],
  );
}

export interface MailOfAccount {
  mailId: string;
  accountId: string;
}

/**
 * Reads one mail for one account. Its row is locked while the homes are saved, and says when it is
 * done, so a second delivery or a second run adds nothing. With no conversation to add homes to, the
 * mail waits for one, for a week.
 */
export async function readAlertMail(
  db: Pool,
  mail: MailOfAccount,
  store: MailStore = storeFromEnv(),
): Promise<string> {
  const { rows } = await db.query<{ allowed: boolean }>(
    `SELECT ${planAllows("m.account_id", "$3")} AS allowed ${STILL_OPEN}`,
    [mail.mailId, mail.accountId, plansOn()],
  );
  if (rows.length === 0) return "already read, or its address is closed";
  const received = isOn() && rows[0]!.allowed ? await store.fetch(mail.mailId) : null;
  const reading = received && readMail(received);
  if (!received || !reading) {
    await finish(db, mail, { state: "dropped" });
    await store.remove(mail.mailId);
    return "dropped";
  }
  const { site, rooms, message } = reading;
  const { addHomes } = await apiModule<{ addHomes: AddHomes }>("homes/member-homes");
  const homes = await inTransaction(db, async (tx) => {
    const locked = await tx.query(`SELECT 1 ${STILL_OPEN} FOR UPDATE OF m`, [
      mail.mailId,
      mail.accountId,
    ]);
    if (locked.rows.length === 0) return 0;
    let added = 0;
    if (site !== null && rooms.length > 0) {
      const { rows: found } = await tx.query(CONVERSATION, [mail.accountId]);
      const conversation = found[0] as { id: string } | undefined;
      if (!conversation) return null;
      const input = { via: "mail", sourceUrl: pageOf(site), seenAt: seenAt(received), rooms };
      added = (await addHomes(tx, conversation.id, input)).added.length;
    }
    await finish(tx, mail, { state: "read", site: site?.id ?? null, homes: added, message });
    return added;
  });
  if (homes === null) return "waiting for a conversation";
  await store.remove(mail.mailId);
  return `${String(homes)} homes${message ? ", and a message to show" : ""}`;
}

const seenAt = ({ created_at }: ReceivedMail): string => {
  const at = Date.parse(created_at);
  return new Date(Number.isNaN(at) ? Date.now() : at).toISOString();
};

// Mails still waiting are tried again for a week. Confirmations go after a week, and the note that a
// mail came after a month.
async function tidyAndRetry(db: Pool): Promise<MailOfAccount[]> {
  await db.query(
    `UPDATE public.mail_door_mails SET message = NULL,
       state = CASE state WHEN 'waiting' THEN 'dropped' ELSE state END
     WHERE received_at < now() - interval '7 days' AND (message IS NOT NULL OR state = 'waiting')`,
  );
  await db.query(
    "DELETE FROM public.mail_door_mails WHERE received_at < now() - interval '30 days'",
  );
  const { rows } = await db.query<MailOfAccount>(
    `SELECT mail_id AS "mailId", account_id AS "accountId" FROM public.mail_door_mails
     WHERE state = 'waiting' AND received_at < now() - interval '30 minutes'
     ORDER BY received_at LIMIT 200`,
  );
  return rows;
}

export default defineJob({
  ...readAlertMailJob,
  schedule: {
    cron: "17 * * * *",
    payloads: async ({ db }) => (await tidyAndRetry(db)).map((mail) => ({ v: 1, ...mail })),
  },
  run: async ({ mailId, accountId }, { db, log }) =>
    log(await readAlertMail(db, { mailId, accountId })),
});
